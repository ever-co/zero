/**
 * T009 (042-cli-agent-verbs, Phase B) — `0 providers list` / `0 adapters` mirror BOOT-TIME resolution
 * READ-ONLY (FR-008..FR-010; Principle 5/8).
 *
 *   - lists every resolved seam → winning impl id (+ isDefault), the active runtime (035), and the
 *     resolved materialize winner (037);
 *   - a seam SELECTED in ever.yml but NOT bound/resolvable is reported selected-but-unresolved
 *     (named, with a reason) — NEVER invented or omitted;
 *   - it RESOLVES NOTHING differently from a real boot (it reads the SAME `ctx.resolved`); read-only.
 *
 * Creds-free / offline-deterministic against the scripted fake kernel resolution (T004), which is
 * `ResolvedRuntime`-shaped over a REAL `@ever-zero/kernel` Registry. Native-generic: ids, never brands.
 */

import { describe, expect, it } from "vitest";
import { listResolvedProviders } from "../../src/ops/agent-verbs.js";
import { makeFakeResolution } from "../fakes.js";

describe("0 providers list / 0 adapters — read-only boot mirror (T009, FR-008..FR-010)", () => {
  it("lists the resolved seams (boundIds) → winning impl from the SAME boot resolution", async () => {
    const resolved = makeFakeResolution();
    const result = await listResolvedProviders(undefined, { resolved });
    expect(result.exitCode).toBe(0);
    const seams = result.json!.providers.map((p) => p.seam);
    // The fake binds these seam winners; each is reported.
    expect(seams).toContain("@ever-zero/core:agent-provider");
    expect(seams).toContain("ever.runtime");
  });

  it("reports the active runtime winner (035) on the registry snapshot", async () => {
    const result = await listResolvedProviders(undefined, { resolved: makeFakeResolution() });
    // The native runtime is the active winner (source `native`).
    expect(result.json!.runtime).toBeTruthy();
    expect(result.json!.runtime!.impl).toBeTruthy();
  });

  it("surfaces a SELECTED-BUT-UNRESOLVED seam honestly (named, never omitted or invented)", async () => {
    const result = await listResolvedProviders(undefined, { resolved: makeFakeResolution() });
    // The fake degrades `deploy-target` — it is reported, with an unresolved flag/reason, never dropped.
    const degraded = result.json!.providers.find((p) => p.seam === "deploy-target");
    expect(degraded, "the selected-but-unresolved seam must be surfaced").toBeTruthy();
    expect((degraded as { unresolved?: boolean }).unresolved).toBe(true);
  });

  it("reports each winner's isDefault flag (the OSS-default rule), honestly", async () => {
    const result = await listResolvedProviders(undefined, { resolved: makeFakeResolution() });
    for (const p of result.json!.providers) {
      expect(typeof p.isDefault).toBe("boolean");
    }
  });

  it("is READ-ONLY — it reflects boot resolution and changes no selection", async () => {
    const resolved = makeFakeResolution();
    const boundBefore = resolved.registry.boundIds().length;
    await listResolvedProviders(undefined, { resolved });
    expect(resolved.registry.boundIds().length).toBe(boundBefore);
  });
});
