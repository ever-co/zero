/**
 * U2 (T004) — the scripted, OFFLINE fakes that drive the CONSUMED seams behind the 042 agent verbs.
 *
 * These fakes are CREDS-FREE / deterministic (no network, no model, no real git) and stand in for
 * the seams the thin-ops delegate to — NOT the verb surface under build (we never mock the seam being
 * built; only the seams it consumes are scripted; Principle 8). Phase B's RED tests drive them.
 *
 *   (a) makeFakeMaterializeDriver — a fake 037 materialization provider/driver: a fixed produced
 *       report with per-artifact strategy (deterministic/ai/copy), a born-`Untrusted` brand, a
 *       configurable gate verdict (pass/fail), an HONEST FidelityMap (incl. an 'absent' element), a
 *       build-cache outDir, an unknown-target rejection, and a listTargets() advertising OPAQUE ids.
 *   (b) makeFakeSkillsRegistry — a fake skills registry/catalog spanning TWO recognized layout
 *       locations incl. a DUPLICATE id (so dedup-with-provenance is exercised).
 *   (c) makeFakeResolution — a fake kernel resolution (ResolvedRuntime-shaped) with resolved winners
 *       per seam + the active runtime + ONE selected-but-unresolved seam (honest degraded status),
 *       readable via the SAME registry.boundIds/tryResolve/isBound surface a real boot exposes.
 *
 * This unit asserts the fakes' SHAPE + determinism so downstream verb tests can rely on them.
 */

import { describe, expect, it } from "vitest";
import { isUntrusted, type MaterializedArtifact } from "@ever-zero/core";
import {
  makeFakeMaterializeDriver,
  makeFakeSkillsRegistry,
  makeFakeResolution,
  FAKE_EXPORT_TARGET,
  FAKE_UNKNOWN_TARGET,
} from "../fakes.js";

describe("T004(a) — the fake 037 materialization driver (offline, deterministic)", () => {
  it("advertises OPAQUE export-target ids (native-generic) incl. an unavailable one", async () => {
    const driver = makeFakeMaterializeDriver();
    const targets = await driver.listTargets();
    const ids = targets.map((t) => t.id);
    expect(ids).toContain(FAKE_EXPORT_TARGET);
    // every advertised id is opaque (no product name) and shaped like "export:<x>"/"runtime:<x>"
    for (const t of targets) {
      expect(t.id).toMatch(/^(export|runtime):[a-z0-9-]+$/);
      expect(typeof t.available).toBe("boolean");
    }
    // honest: at least one advertised target is NOT available (its plugin is not installed)
    expect(targets.some((t) => t.available === false)).toBe(true);
  });

  it("materialize() returns a born-Untrusted artifact batch the policy gate must clear (P6)", async () => {
    const driver = makeFakeMaterializeDriver();
    const out = await driver.materialize(FAKE_EXPORT_TARGET);
    // structurally an Untrusted<MaterializedArtifact[]> — the brand asserts it must be gated
    expect(isUntrusted(out)).toBe(true);
    const artifacts = out as unknown as MaterializedArtifact[];
    expect(artifacts.length).toBeGreaterThan(0);
    for (const a of artifacts) {
      expect(typeof a.path).toBe("string");
      expect(a.bytes).toBeInstanceOf(Uint8Array);
      expect(a.provenance.status).toBe("Untrusted");
    }
  });

  it("covers all three strategies across its artifacts (deterministic / ai / copy)", async () => {
    const driver = makeFakeMaterializeDriver();
    const report = driver.report();
    const strategies = new Set(report.artifacts.map((a) => a.strategy));
    expect(strategies).toEqual(new Set(["deterministic", "ai", "copy"]));
  });

  it("reports an HONEST FidelityMap with a 'full', a 'partial', and an 'absent' element", () => {
    const driver = makeFakeMaterializeDriver();
    const values = new Set(driver.report().fidelity.values());
    expect(values.has("full")).toBe(true);
    expect(values.has("partial")).toBe(true);
    expect(values.has("absent")).toBe(true);
  });

  it("writes to a build-cache outDir OUTSIDE the data repo (never under .ever/)", () => {
    const driver = makeFakeMaterializeDriver();
    const outDir = driver.report().outDir;
    expect(outDir).not.toMatch(/[\\/]\.ever([\\/]|$)/);
  });

  it("the gate verdict is configurable — pass by default, fail when scripted (no green-on-failure)", () => {
    expect(makeFakeMaterializeDriver().report().gated).toBe(true);
    expect(makeFakeMaterializeDriver({ gate: "fail" }).report().gated).toBe(false);
  });

  it("rejects an unknown target deterministically (typed, never a fabricated artifact)", async () => {
    const driver = makeFakeMaterializeDriver();
    await expect(driver.materialize(FAKE_UNKNOWN_TARGET)).rejects.toThrow(/unknown-target/);
  });
});

describe("T004(b) — the fake skills registry/catalog (two layout locations + a duplicate id)", () => {
  it("spans TWO recognized locations with distinct provenance (layout|point|catalog)", () => {
    const reg = makeFakeSkillsRegistry();
    const sources = new Set(reg.all().map((s) => s.source));
    expect(sources.size).toBeGreaterThanOrEqual(2);
    // every entry carries an honest origin path
    for (const s of reg.all()) {
      expect(typeof s.origin).toBe("string");
      expect((s.origin as string).length).toBeGreaterThan(0);
    }
  });

  it("includes a DUPLICATE id across two locations (so dedup-with-provenance is exercised)", () => {
    const reg = makeFakeSkillsRegistry();
    const ids = reg.all().map((s) => s.id);
    const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
    expect(dupes.length).toBeGreaterThan(0);
  });

  it("exposes a per-id lookup that returns the manifest + allowedTools, and undefined for unknown", () => {
    const reg = makeFakeSkillsRegistry();
    const known = reg.all()[0]!;
    const detail = reg.get(known.id);
    expect(detail?.manifest.name).toBeTruthy();
    expect(reg.get("definitely-not-a-real-skill")).toBeUndefined();
  });
});

describe("T004(c) — the fake kernel resolution (ResolvedRuntime-shaped, one unresolved seam)", () => {
  it("resolves winners per seam readable via the SAME registry.boundIds/isBound surface", () => {
    const res = makeFakeResolution();
    const bound = res.registry.boundIds();
    expect(bound.length).toBeGreaterThan(0);
    // every bound id is resolvable through tryResolve (the read-only mirror listResolvedProviders uses)
    for (const id of bound) {
      expect(res.registry.isBound({ id } as never)).toBe(true);
    }
  });

  it("carries the active runtime (035) with a source plugin name", () => {
    const res = makeFakeResolution();
    expect(res.runtime).toBeDefined();
    expect(typeof res.runtime!.source).toBe("string");
  });

  it("carries the resolved materialize winner (037) so `0 export` has a front door", () => {
    const res = makeFakeResolution();
    expect(res.materialize?.provider).toBeDefined();
    expect(typeof res.materialize!.source).toBe("string");
  });

  it("reports ONE selected-but-unresolved seam honestly in degraded (never invented/omitted)", () => {
    const res = makeFakeResolution();
    expect(res.degraded.length).toBe(1);
    expect(typeof res.degraded[0]).toBe("string");
  });
});
