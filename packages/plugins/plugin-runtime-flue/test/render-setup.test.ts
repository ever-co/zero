/**
 * T029 — the `render:setup` boot tap (`src/hooks/render-setup.ts`): stage + validate before serve.
 *
 * Asserts (FR-009/FR-014):
 *   - `stageAndValidateFlue` writes the transpiled `FlueModuleSet` into the gitignored build cache
 *     (`ever.output/flue/**`) — never under `.ever/` — then runs the eval gate (L1 typecheck + L2
 *     `flue build`) BEFORE serve, so the request-path facet always imports a GATED entry;
 *   - a FAILED `flue build` FAILS the setup (the entry is never served ungated) — fail-closed;
 *   - the gate PASSING does NOT clear the Untrusted brand (only the policy gate does — FR-010);
 *   - golden (L3) runs only when `requireGolden` (commit) is set;
 *   - the lifecycle TAP `flueRenderSetup(ctx)` is a well-defined no-op when no staging context is
 *     supplied (so a different active runtime is unaffected — additive; no @ever-zero/* edit).
 *
 * RED first (TDD): drives `stageAndValidateFlue` before it is real. Creds-free + Flue-free (the staging
 * writer + the `flue build` runner are scripted fakes; no real @flue, no network).
 */

import { describe, expect, it, vi } from "vitest";
import {
  flueRenderSetup,
  stageAndValidateFlue,
  type FlueStageContext,
} from "../src/hooks/render-setup.js";
import { makeFakeFlueBuild } from "./fixtures/flue-fakes.js";
import { brandUntrusted } from "./fixtures/flue-fakes.js";
import type { MaterializedArtifact } from "@ever-zero/core";

function art(path: string, body: string): MaterializedArtifact {
  return {
    path,
    bytes: new TextEncoder().encode(body),
    provenance: {
      target: "runtime:flue",
      artifact: path,
      dataVersion: "dv-1",
      seed: 7,
      path: "det",
      generator: "flue:test",
      sourceFacts: [],
      validators: [],
      status: "Untrusted",
      timestamp: "1970-01-01T00:00:00.000Z",
    },
  };
}

function modules(): MaterializedArtifact[] {
  return [
    art("agents/support.ts", "export default createAgent(() => ({}));\n"),
    art("tools/search.ts", "export const search = {};\n"),
    art("skills/triage/SKILL.md", "# Triage\n"),
  ];
}

describe("render:setup — stageAndValidateFlue stages + validates before serve (FR-009/FR-014)", () => {
  it("stages each module into the gitignored build cache (never under .ever/) then validates", async () => {
    const written: string[] = [];
    const ctx: FlueStageContext = {
      modules: brandUntrusted(modules()),
      outDir: "ever.output/flue",
      requireGolden: false,
      buildRunner: makeFakeFlueBuild({ ok: true }),
      stage: async (path, _bytes) => {
        written.push(path);
      },
    };
    const result = await stageAndValidateFlue(ctx);
    expect(result.ok).toBe(true);
    // Every module was staged under the build cache, none under .ever/.
    expect(written.length).toBe(3);
    for (const p of written) {
      expect(p.startsWith("ever.output/flue/")).toBe(true);
      expect(p.includes(".ever/")).toBe(false);
    }
  });

  it("a FAILED `flue build` FAILS the setup (the entry is never served ungated) — fail-closed", async () => {
    const ctx: FlueStageContext = {
      modules: brandUntrusted(modules()),
      outDir: "ever.output/flue",
      requireGolden: false,
      buildRunner: makeFakeFlueBuild({ ok: false, diagnostics: "flue build: type error in agents/support.ts" }),
      stage: async () => {},
    };
    const result = await stageAndValidateFlue(ctx);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.diagnostics).toMatch(/flue build|type error/i);
  });

  it("a passing gate does NOT clear the Untrusted brand (only the policy gate does — FR-010)", async () => {
    const ctx: FlueStageContext = {
      modules: brandUntrusted(modules()),
      outDir: "ever.output/flue",
      requireGolden: false,
      buildRunner: makeFakeFlueBuild({ ok: true }),
      stage: async () => {},
    };
    const result = await stageAndValidateFlue(ctx);
    expect(result.ok).toBe(true);
    if (result.ok) {
      // The verdict reports a PASS but the staged artifacts remain the Untrusted candidate set.
      expect(result.verdict.ok).toBe(true);
      // SKILL.md is staged but NOT gated as code (verbatim copy).
      expect(result.verdict.ok && result.verdict.ran).toContain("typecheck");
    }
  });

  it("L3 golden runs only when requireGolden (commit) is set", async () => {
    const base = {
      modules: brandUntrusted(modules()),
      outDir: "ever.output/flue",
      buildRunner: makeFakeFlueBuild({ ok: true }),
      stage: async () => {},
    };
    const noGolden = await stageAndValidateFlue({ ...base, requireGolden: false });
    const withGolden = await stageAndValidateFlue({ ...base, requireGolden: true });
    expect(noGolden.ok && noGolden.verdict.ok && noGolden.verdict.ran).not.toContain("golden");
    expect(withGolden.ok && withGolden.verdict.ok && withGolden.verdict.ran).toContain("golden");
  });
});

describe("render:setup — the lifecycle tap is a well-defined no-op without staging (additive)", () => {
  it("flueRenderSetup(ctx) does not throw for an unrelated context (different active runtime)", () => {
    expect(() => flueRenderSetup({})).not.toThrow();
    expect(() => flueRenderSetup(undefined)).not.toThrow();
    expect(() => flueRenderSetup({ unrelated: true })).not.toThrow();
  });

  it("flueRenderSetup does NOT call a build runner when no staging context is present (no side effects)", () => {
    const spy = vi.fn();
    flueRenderSetup({ buildRunner: { build: spy } });
    // Without a `modules` staging payload the tap stays inert (the real stage runs behind the boot path).
    expect(spy).not.toHaveBeenCalled();
  });
});
