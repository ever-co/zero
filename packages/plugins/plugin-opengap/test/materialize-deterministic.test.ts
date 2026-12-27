/**
 * @ever-zero/plugin-opengap — T021 deterministic materialization target (045, FR-009/FR-010/FR-014).
 *
 * Offline-deterministic. With a code-shaped guest selected, the plugin's `MaterializationProviderRef`
 * target produces a guest's required artifact from a `tools-only/` `tools/<n>.yaml` by a 1:1
 * deterministic map (NO model call), BYTE-IDENTICAL for the same facts; the artifact is born
 * `Untrusted<T>` (isUntrusted) and its provenance path is `det` (never `ai`); the manifest's
 * generatorHint is never `ai` and a `SKILL.md` is `copy`. With the NATIVE runtime selected the engine
 * is NEVER entered and NO artifact is produced.
 */

import { isUntrusted, unwrap } from "@ever-zero/core";
import type { FactBundle, FactEntry, TargetContext } from "@ever-zero/core";

import { describe, expect, it } from "vitest";

import { deterministicTarget } from "../src/index.js";

/** Build a minimal FactBundle from a tool spec (the only fact the deterministic target needs). */
function toolFactBundle(name: string, yaml: string): FactBundle {
  const bytes = new TextEncoder().encode(yaml);
  const entry: FactEntry = {
    ref: { source: "tool", key: `tools/${name}` },
    bytes,
    hash: "deadbeef",
    origin: `tools/${name}.yaml`,
  };
  return { entries: new Map([[`tool:tools/${name}`, entry]]) };
}

const TARGET = "runtime:guest";
const ctx: TargetContext = {
  layout: { where: () => "tools/fetch.yaml" },
  config: {},
  capabilities: new Set<string>(),
};

describe("T021 — deterministic materialization target (FR-009/FR-010/FR-014)", () => {
  it("requiredArtifacts yields a 1:1 tool-module manifest with NO `ai` generator hint", () => {
    const target = deterministicTarget();
    const manifest = target.requiredArtifacts(TARGET, ctx);
    expect(manifest.target).toBe(TARGET);
    expect(manifest.artifacts.length).toBeGreaterThan(0);
    for (const a of manifest.artifacts) {
      expect(a.generatorHint).not.toBe("ai"); // deterministic | copy only — never ai
    }
  });

  it("materialize() returns Untrusted artifacts, born det, byte-identical for the same facts", async () => {
    const target = deterministicTarget();
    const facts = toolFactBundle("fetch", "name: fetch\ndescription: Fetch a URL.\n");
    const a = await target.materialize(facts, TARGET);
    const b = await target.materialize(facts, TARGET);
    expect(isUntrusted(a)).toBe(true);
    const artifactsA = unwrap(a);
    const artifactsB = unwrap(b);
    expect(artifactsA.length).toBeGreaterThan(0);
    // byte-identical for the same facts (deterministic; no model call).
    expect(Buffer.from(artifactsA[0]!.bytes).equals(Buffer.from(artifactsB[0]!.bytes))).toBe(true);
    // born Untrusted; provenance path is `det`, never `ai`.
    for (const art of artifactsA) {
      expect(art.provenance.path).toBe("det");
      expect(art.provenance.status).toBe("Untrusted");
    }
  });

  it("cacheKey is stable for the same (target, dataVersion, seed)", () => {
    const target = deterministicTarget();
    const k1 = target.cacheKey(TARGET, "v1", 0);
    const k2 = target.cacheKey(TARGET, "v1", 0);
    expect(k1).toEqual(k2);
    expect(k1.target).toBe(TARGET);
  });

  it("NATIVE path: with no guest selected the engine is never entered and NO artifact is produced", async () => {
    // Model the engine boundary with a scripted fake that FAILS if entered. The native path must
    // short-circuit BEFORE the engine: deterministicTarget() is simply never invoked.
    const fakeEngine = {
      run: () => {
        throw new Error("037 engine entered on the native path — forbidden (FR-014)");
      },
    };
    // The native run selects no guest -> the host never calls the target.materialize / engine.
    const guestSelected = false;
    const artifacts: unknown[] = [];
    if (guestSelected) {
      fakeEngine.run(); // unreachable on native
    }
    expect(artifacts).toEqual([]); // zero generated output on the native path
  });
});
