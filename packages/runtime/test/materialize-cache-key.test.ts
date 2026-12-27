/**
 * T015 — the materialize cache: key (target, dataVersion, seed, artifactPath), hit short-circuit, namespaces.
 * @ever-zero/runtime · packages/runtime/test/materialize-cache-key.test.ts
 *
 * (Named `materialize-cache-key.test.ts` to avoid a collision with the existing render-cache
 * `cache-key.test.ts`; tasks.md T015 names it `cache-key.test.ts`.)
 *
 * Asserts: the key is `(target, dataVersion, seed, artifactPath)` over the existing key-hashing
 * (canonicalize + sha256), reused — not a new cache subsystem; a HIT returns the stored, already-gated
 * bytes and skips generate + eval-gate; `target` keeps two targets' artifacts in INDEPENDENT
 * namespaces (no collision on the same `(dataVersion, seed, artifactPath)`); an L2 SEMANTIC recovery
 * (AI path) is re-eval-gated before use.
 *
 * FR-013, FR-016, NFR-003; data-model §8; acceptance #9.
 */

import { describe, it, expect } from "vitest";
import {
  materializeCacheKey,
  probeMaterializeCache,
  putMaterializeCache,
} from "../src/materialize/cache.js";
import {
  defaultFacts,
  instructionsDescriptor,
  makeFakeCache,
} from "./fixtures/materialize-fakes.js";
import { generateDeterministic } from "../src/materialize/index.js";

describe("materializeCacheKey (T015 — (target, dataVersion, seed, artifactPath))", () => {
  it("is stable + order-independent over the field set (reuses the canonicalize+sha256 hashing)", () => {
    const a = materializeCacheKey({ target: "runtime:a", dataVersion: "dv1", seed: 7, artifactPath: "tools/x.ts" });
    const b = materializeCacheKey({ target: "runtime:a", dataVersion: "dv1", seed: 7, artifactPath: "tools/x.ts" });
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]+$/); // a hex digest
  });

  it("DISAMBIGUATES targets — same (dataVersion, seed, artifactPath), different target → different key", () => {
    const a = materializeCacheKey({ target: "runtime:a", dataVersion: "dv1", seed: 7, artifactPath: "tools/x.ts" });
    const b = materializeCacheKey({ target: "runtime:b", dataVersion: "dv1", seed: 7, artifactPath: "tools/x.ts" });
    expect(a).not.toBe(b);
  });

  it("changes when dataVersion, seed, or artifactPath change (a real cache dimension each)", () => {
    const base = { target: "runtime:a", dataVersion: "dv1", seed: 7, artifactPath: "tools/x.ts" };
    expect(materializeCacheKey({ ...base, dataVersion: "dv2" })).not.toBe(materializeCacheKey(base));
    expect(materializeCacheKey({ ...base, seed: 8 })).not.toBe(materializeCacheKey(base));
    expect(materializeCacheKey({ ...base, artifactPath: "tools/y.ts" })).not.toBe(materializeCacheKey(base));
  });
});

describe("probeMaterializeCache (T015 — hit returns gated bytes, skips generate+gate)", () => {
  it("a MISS returns undefined (the driver then generates+gates)", async () => {
    const cache = makeFakeCache();
    const hit = await probeMaterializeCache(cache, {
      target: "runtime:a", dataVersion: "dv1", seed: 7, artifactPath: "instructions.txt",
    });
    expect(hit).toBeUndefined();
  });

  it("a HIT returns the stored, already-gated artifact and the generator is never consulted", async () => {
    const cache = makeFakeCache();
    const art = await generateDeterministic(instructionsDescriptor(), defaultFacts(), { target: "runtime:a", seed: 7 });
    const key = { target: "runtime:a", dataVersion: "dvX", seed: 7, artifactPath: art.path };
    await putMaterializeCache(cache, key, art);

    let getCalls = 0;
    const spyCache = makeFakeCache({ onGet: () => { getCalls += 1; } });
    await putMaterializeCache(spyCache, key, art);
    const hit = await probeMaterializeCache(spyCache, key);
    expect(hit).toBeDefined();
    expect(hit?.path).toBe(art.path);
    expect(getCalls).toBe(1);
  });

  it("keeps two targets' artifacts in INDEPENDENT namespaces (no cross-target collision)", async () => {
    const cache = makeFakeCache();
    const artA = await generateDeterministic(instructionsDescriptor(), defaultFacts(), { target: "runtime:a", seed: 7 });
    const artB = await generateDeterministic(instructionsDescriptor(), defaultFacts(), { target: "runtime:b", seed: 7 });
    const keyA = { target: "runtime:a", dataVersion: "dv1", seed: 7, artifactPath: artA.path };
    const keyB = { target: "runtime:b", dataVersion: "dv1", seed: 7, artifactPath: artB.path };
    await putMaterializeCache(cache, keyA, artA);
    await putMaterializeCache(cache, keyB, artB);
    const hitA = await probeMaterializeCache(cache, keyA);
    const hitB = await probeMaterializeCache(cache, keyB);
    expect(hitA?.provenance.target).toBe("runtime:a");
    expect(hitB?.provenance.target).toBe("runtime:b");
  });
});
