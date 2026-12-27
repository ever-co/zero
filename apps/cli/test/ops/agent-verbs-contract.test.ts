/**
 * U1 (T001/T002) — the 042 agent-verb contract is VENDORED into apps/cli and the thin-ops module
 * exports the delegation signatures. (U3 / T005-T014 implemented the ops; this contract test was
 * updated additively to assert the IMPLEMENTED honest-failure posture rather than the prior stub.)
 *
 * Two invariants this unit lands:
 *   1. apps/cli/src/ops/agent-verbs-contract.ts is a verbatim mirror of the AUTHORITATIVE spec copy
 *      docs/specs/042-cli-agent-verbs/contracts/cli-agent-verbs.ts (CON-001) — it carries the
 *      surface shapes source imports, references the REAL @ever-zero/core types (not the illustrative
 *      ./generation-layer.js path), and is NATIVE-generic (no product names; NFR-007).
 *   2. apps/cli/src/ops/agent-verbs.ts exports the seven thin-op signatures
 *      (resolveExportTarget/runExport/listTargets, listSkills/skillInfo, listResolvedProviders,
 *      scaffoldBlankSkill) — pure delegation (NFR-001: no @ever-zero/runtime engine / @ever-zero/plugin
 *      registry import). With NO injected deps each op fails HONESTLY with a typed code (or a typed
 *      throw for resolveExportTarget), never a fabricated success (Principle 5).
 */

import { describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, "..", "..", "src");

describe("042 agent-verbs contract is vendored (T001) — native-generic, real @ever-zero/core types", () => {
  it("agent-verbs-contract.ts exists, cites the spec copy as authoritative, and uses real @ever-zero/core types", async () => {
    const vendored = await fs.readFile(path.join(SRC, "ops", "agent-verbs-contract.ts"), "utf8");
    // header points back at the authoritative spec copy
    expect(vendored).toContain("docs/specs/042-cli-agent-verbs/contracts/cli-agent-verbs.ts");
    // the illustrative 037 import was fixed to the REAL core types
    expect(vendored).not.toContain("./generation-layer.js");
    expect(vendored).toContain("@ever-zero/core");
    // load-bearing surface shapes carried over
    for (const name of [
      "ExportReport",
      "ExportTargetInfo",
      "SkillSummary",
      "SkillDetail",
      "ResolvedProvider",
      "ResolvedRegistry",
      "ScaffoldResult",
      "BlankSkillManifest",
      "AgentVerbResult",
      "AgentVerbError",
    ]) {
      expect(vendored, `vendored contract is missing ${name}`).toContain(name);
    }
  });

  it("the vendored contract is native-generic — NO external product names", async () => {
    const vendored = await fs.readFile(path.join(SRC, "ops", "agent-verbs-contract.ts"), "utf8");
    const lower = vendored.toLowerCase();
    for (const product of ["vercel", "openai", "anthropic", "claude", "next.js", "nextjs", "astro"]) {
      expect(lower.includes(product), `vendored contract names a product: ${product}`).toBe(false);
    }
  });

  it("the vendored shapes are importable as types", async () => {
    const mod = await import("../../src/ops/agent-verbs-contract.js");
    // type-only re-exports leave no runtime members; importing must not throw
    expect(mod).toBeTruthy();
  });
});

describe("042 thin-ops module — pure delegation surface (T002 signatures; T005-T014 implemented)", () => {
  it("exports the seven thin-op signatures (the load-bearing contract downstream units import)", async () => {
    const ops = await import("../../src/ops/agent-verbs.js");
    const fns = [
      "resolveExportTarget",
      "runExport",
      "listTargets",
      "listSkills",
      "skillInfo",
      "listResolvedProviders",
      "scaffoldBlankSkill",
    ] as const;
    for (const fn of fns) {
      expect(typeof (ops as Record<string, unknown>)[fn], `${fn} is not exported`).toBe("function");
    }
  });

  it("with NO injected deps, each op fails HONESTLY (typed code / typed throw) — never not-implemented (P5)", async () => {
    const ops = await import("../../src/ops/agent-verbs.js");
    // resolveExportTarget THROWS a typed error (no driver resolved); the rest return a typed failure
    // result with a non-zero exit + a typed AgentVerbError code — never a fabricated success.
    await expect(ops.resolveExportTarget("export:a")).rejects.toThrow(/provider-unresolved/);
    await expect(ops.resolveExportTarget("export:a")).rejects.not.toThrow(/not-implemented/);

    const resultOps: Array<readonly [string, Promise<{ exitCode: number; json?: unknown }>]> = [
      ["runExport", ops.runExport("export:a")],
      ["listSkills", ops.listSkills()],
      ["skillInfo", ops.skillInfo("x")],
      ["listResolvedProviders", ops.listResolvedProviders()],
      ["scaffoldBlankSkill", ops.scaffoldBlankSkill("x")],
    ];
    for (const [name, p] of resultOps) {
      const r = await p;
      expect(r.exitCode, `${name} must fail typed (non-zero) with no deps`).not.toBe(0);
      expect((r.json as { code?: string }).code, `${name} must carry a typed code`).toBeTruthy();
      expect((r.json as { code?: string }).code).not.toBe("not-implemented");
    }
    // listTargets with no driver honestly returns an empty discovery set (no provider armed).
    expect(await ops.listTargets()).toEqual([]);
  });

  it("the thin-ops module imports NO engine/registry — pure delegation surface (NFR-001)", async () => {
    const src = await fs.readFile(path.join(SRC, "ops", "agent-verbs.ts"), "utf8");
    const imports = [...src.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]!);
    // must NOT reach into the generation engine or a second registry/resolution path
    for (const bad of ["@ever-zero/runtime", "@ever-zero/plugin"]) {
      expect(imports.includes(bad), `agent-verbs.ts imports forbidden ${bad} (NFR-001)`).toBe(false);
    }
  });
});
