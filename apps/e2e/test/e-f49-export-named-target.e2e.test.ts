/**
 * E-F49 · `0 export <named-target>` resolves a NAMED export adapter THROUGH THE KERNEL and materializes
 * its framework-native files (046-export-adapters · 037 generation/materialization layer · 042 verb).
 *
 * What was MISSING (the 046↔042 reconciliation gap): the eight `@ever-zero/export-*` adapters worked through
 * the engine (E-F48), but `ExportAdapterRef` was never resolved THROUGH THE KERNEL — `0 export` took an
 * opaque id only. This flow closes that: it boots the REAL kernel with the REAL `@ever-zero/export-claude-code`
 * plugin, proves the accumulating `ever.export` registry resolved at boot, then drives the REAL CLI
 * named-target path (`makeExportDriverForTarget` → `runExport`) so `0 export claude-code` produces Claude
 * Code's expected files (CLAUDE.md + AGENTS.md).
 *
 * It drives REAL product code end-to-end (NO mock of the unit under build):
 *   - the REAL kernel boot (`bootFromPlugins`) + the REAL `resolveExportAdapters` (the kernel binds the
 *     accumulating `ever.export` registry from the installed adapter — no TOKEN_REDECLARED);
 *   - the REAL `@ever-zero/export-claude-code` plugin (its REAL `claudeCodeRegistry` + `claudeCodeAdapter`);
 *   - the REAL CLI named-target wire `makeExportDriverForTarget(...)` (ops/export-driver.ts), which
 *     resolves the named adapter through the kernel registry and adapts it onto the 042 `ExportDriver`;
 *   - the REAL 042 verb `runExport(...)` (ops/agent-verbs.ts) projecting the honest `ExportReport`;
 *   - the REAL @ever-zero/runtime `materialize(...)` engine the driver hands the adapter to as `deps.target`.
 *
 * CREDS-FREE / offline-deterministic: the instructions fact is authored on disk in a temp project; the
 * deterministic 1:1 export elements never call a model. The artifacts are born `Untrusted` and cleared
 * ONLY by the policy gate (Principle 6); the produced files land OUTSIDE the data repo (`.ever-build/`, P1).
 *
 * Grounding: docs/specs/046-export-adapters (FR-001 named scope, FR-002 declares its manifest, FR-009
 *   honest fidelity), docs/specs/037-generation-layer (FR-007/NFR-002), Principle 1/5/6/8.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { bootFromPlugins } from "@ever-zero/kernel";
import type { KernelOptions, SecretsProvider } from "@ever-zero/kernel";

// The REAL Claude Code export plugin + its native output paths, imported by SOURCE path (the E-F48
// convention) so this app's tree need not carry each plugin's package as a dependency.
import claudeCodePlugin from "../../../packages/plugins/export-claude-code/src/index.js";
import {
  CLAUDE_PROMPT_PATH,
  CLAUDE_INSTRUCTIONS_PATH,
} from "../../../packages/plugins/export-claude-code/src/manifest.js";

// The REAL CLI named-target wire (the unit under build), imported by SOURCE path.
import { makeExportDriverForTarget } from "../../../apps/cli/src/ops/export-driver.js";
import { runExport } from "../../../apps/cli/src/ops/agent-verbs.js";

const INSTRUCTIONS_TEXT =
  "You are a terse triage assistant. Sort the inbox by urgency and never invent a ticket.";

const fakeSecrets: SecretsProvider = { get: () => undefined, has: () => false };

function kernelOpts(root: string): KernelOptions {
  return {
    root,
    env: { NODE_ENV: "test" },
    selection: { providers: {}, extensions: [] },
    mode: "dev",
    secretsProvider: fakeSecrets,
  };
}

let cwd: string;

beforeEach(async () => {
  cwd = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e-f49-"));
  // Author the recognized instructions fact the adapter sources its 1:1 artifacts from.
  await fs.writeFile(path.join(cwd, "instructions.md"), INSTRUCTIONS_TEXT, "utf8");
});
afterEach(async () => {
  await fs.rm(cwd, { recursive: true, force: true });
});

describe("E-F49 · 0 export <named-target> through the kernel (Claude Code → CLAUDE.md/AGENTS.md)", () => {
  it("the kernel resolves the accumulating ever.export registry from the installed adapter (no redeclare)", async () => {
    const resolved = await bootFromPlugins(kernelOpts(cwd), [claudeCodePlugin]);
    // 046: the accumulating `ever.export` ref resolved through the kernel (the deferred 042 wire, landed).
    expect(resolved.exportAdapters).toBeDefined();
    expect(resolved.exportAdapters?.sources).toContain("@ever-zero/export-claude-code");
    // The named adapter is discoverable by id through the merged registry.
    expect(resolved.exportAdapters!.registry.get("claude-code")).toBeDefined();
  });

  it("`0 export claude-code` materializes CLAUDE.md + AGENTS.md with the instructions fact 1:1 (Trusted)", async () => {
    const resolved = await bootFromPlugins(kernelOpts(cwd), [claudeCodePlugin]);

    // The REAL CLI named-target wire: resolve the named adapter through the kernel registry, build the driver.
    const driver = makeExportDriverForTarget("claude-code", { resolved, cwd });
    expect(driver).toBeDefined();

    // The REAL 042 verb drives the engine through the named adapter + projects the honest ExportReport.
    const result = await runExport("claude-code", undefined, { resolved, driver });
    expect(result.exitCode).toBe(0);
    const report = result.json!;

    // The named target id is surfaced; the artifacts are exactly Claude Code's two declared files.
    expect(report.target).toBe("claude-code");
    const producedPaths = new Set(report.artifacts.map((a) => a.path));
    expect(producedPaths).toEqual(new Set([CLAUDE_PROMPT_PATH, CLAUDE_INSTRUCTIONS_PATH]));
    // Both gates cleared; each artifact is born Untrusted then cleared to Trusted by the policy gate (P6).
    expect(report.gated).toBe(true);
    for (const a of report.artifacts) expect(a.status).toBe("Trusted");
    // The per-element fidelity is the adapter's honest map (instructions are fully expressible).
    expect(report.fidelity.get("instructions")).toBe("full");

    // The produced files are on disk OUTSIDE the data repo (`.ever-build/`, never under `.ever/`, P1),
    // each folding the instructions fact 1:1 + carrying the generic generated-artifact banner.
    expect(report.outDir).not.toContain(".ever/");
    for (const rel of [CLAUDE_PROMPT_PATH, CLAUDE_INSTRUCTIONS_PATH]) {
      const text = await fs.readFile(path.join(cwd, ".ever-build", rel), "utf8");
      expect(text).toContain(INSTRUCTIONS_TEXT);
      expect(text).toContain("generated artifact");
    }
  });

  it("an UNKNOWN named target falls back to the opaque-id path (no driver fabricated, back-compat)", async () => {
    const resolved = await bootFromPlugins(kernelOpts(cwd), [claudeCodePlugin]);
    // 'export:ghost' is not an installed adapter ⇒ the driver is undefined; the verb then reports the
    // dormant seam honestly (provider-unresolved), never a fabricated artifact (Principle 5).
    const driver = makeExportDriverForTarget("export:ghost", { resolved, cwd });
    expect(driver).toBeUndefined();
    const result = await runExport("export:ghost", undefined, { resolved });
    expect(result.exitCode).not.toBe(0);
    expect((result.json as { code?: string }).code).toBe("provider-unresolved");
  });
});
