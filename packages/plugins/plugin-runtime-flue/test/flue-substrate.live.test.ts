/**
 * T034 / NFR-009 — the REAL Flue substrate, GATED on the toolchain (skip-green otherwise).
 *
 * This is the *.live leg the completeness bar (NFR-009) requires: it exercises the REAL Flue substrate
 * end-to-end — a REAL `@flue/runtime` in-process load AND a REAL `flue build` through the public CLI —
 * rather than the creds-free fakes the always-run suite uses. Both legs are gated:
 *   - `describe.skipIf(!REAL_FLUE)` — `@flue/runtime` resolvable in this environment; and
 *   - each `flue build` leg is gated on the `flue` CLI being on PATH.
 * A fresh checkout (the CI/creds-free reality) has neither, so this file SKIPS GREEN; where the Flue
 * toolchain is installed (locally / nightly) it RUNS the real substrate.
 *
 * The seams under test are the ones the audit flagged as never realized in a real boot path:
 *   - {@link loadRealFlueEngine}: import the generated agent ENTRY module (which imports @flue/runtime)
 *     and adapt its createAgent() agent to one in-process turn (FR-011); and
 *   - {@link spawnFlueBuildRunner}: run the runtime's OWN validator, the real `flue build` (FR-009).
 */

import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  loadRealFlueEngine,
  spawnFlueBuildRunner,
  renderFlueAgent,
  type FlueAgentFacts,
} from "../src/index.js";

// --- toolchain gates (both absent on a fresh checkout → skip-green) ---------------------------------
const require_ = createRequire(import.meta.url);
function hasRealFlueRuntime(): boolean {
  try {
    require_.resolve("@flue/runtime");
    return true;
  } catch {
    return false;
  }
}
function hasFlueCli(): boolean {
  try {
    const probe = spawnSync("flue", ["--version"], { stdio: "ignore", shell: false });
    return probe.error === undefined && (probe.status === 0 || probe.status === null);
  } catch {
    return false;
  }
}
const REAL_FLUE = hasRealFlueRuntime();
const HAS_CLI = hasFlueCli();

const AGENT_FACTS: FlueAgentFacts = {
  name: "support",
  model: "anthropic/claude-sonnet-4-6",
  instructions: "You are the Acme support agent. Ground every answer in the careers facts.",
  tools: [],
  skills: [],
};

describe.skipIf(!REAL_FLUE)("REAL Flue substrate (skipIf no @flue/runtime)", () => {
  it("@flue/runtime resolves + the generated entry module loads through the REAL in-process leg", async () => {
    // Stage the deterministically-generated entry module (it imports @flue/runtime) and load it for real.
    const dir = mkdtempSync(join(tmpdir(), "flue-live-"));
    try {
      mkdirSync(join(dir, "agents"), { recursive: true });
      const entry = join(dir, "agents", "support.ts");
      writeFileSync(entry, renderFlueAgent(AGENT_FACTS), "utf8");
      // The REAL loader imports the module via @flue/runtime + adapts createAgent() to one turn (FR-011).
      const engine = await loadRealFlueEngine(entry);
      expect(typeof engine.runOnce).toBe("function");
      expect(typeof engine.streamOnce).toBe("function");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.skipIf(!HAS_CLI)("a REAL `flue build` runs as the L2 validator over a staged tree (FR-009)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "flue-build-live-"));
    try {
      mkdirSync(join(dir, "agents"), { recursive: true });
      writeFileSync(join(dir, "agents", "support.ts"), renderFlueAgent(AGENT_FACTS), "utf8");
      const runner = spawnFlueBuildRunner();
      const verdict = await runner.build(dir);
      // The verdict is the REAL CLI's — we assert it produced a structured verdict (ok/diagnostics),
      // not the specific pass/fail (the sample tree's buildability depends on the installed Flue).
      expect(typeof verdict.ok).toBe("boolean");
      expect(typeof verdict.diagnostics).toBe("string");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
