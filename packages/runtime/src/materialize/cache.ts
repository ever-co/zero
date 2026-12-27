/**
 * 037 materialize engine — the per-artifact cache: key + probe + put (T032).
 * @ever-zero/runtime · packages/runtime/src/materialize/cache.ts
 *
 * Role: the cache leg of the DRIVE half. The key is `(target, dataVersion, seed, artifactPath)` —
 * `target` keeps two targets' artifacts in INDEPENDENT namespaces (no collision on the same
 * `(dataVersion, seed, artifactPath)`), `artifactPath` keeps ONE cache entry per artifact. The key is
 * hashed with the SAME canonicalize+sha256 convention the render cache uses (`../cache/key.ts`) — a
 * canonical, order-independent JSON encoding → sha256 — so the materialize cache shares the render
 * cache's truth model rather than forking a parallel one.
 *
 * The engine depends on a MINIMAL cache PORT ({@link MaterializeCachePort}: get/set by string key over
 * the gated entry) that a `CacheProvider` satisfies via a thin adapter — it does NOT fork a parallel
 * cache subsystem and does NOT force artifact bytes through the RenderPlan-typed getExact/setExact. A
 * HIT returns the stored, already-gated bytes so the driver short-circuits BEFORE gather/generate/eval
 * (mirroring `handle.ts` `if (!ctx.hit)`); an L2 SEMANTIC recovery (AI path) is re-eval-gated before
 * use (the driver, not this module, runs that re-gate). Reuses the `@ever-zero/core`
 * `MaterializeKey`/`MaterializedArtifact` shapes; NO vendor (CON-001, NFR-007). Makes T015 green.
 */

import { createHash } from "node:crypto";
import type { MaterializeKey, MaterializedArtifact } from "@ever-zero/core";

/** The value stored per cache entry: an already-gated materialize artifact (bytes + provenance). */
export interface MaterializeCacheEntry {
  readonly artifact: MaterializedArtifact;
}

/**
 * The MINIMAL cache port the engine depends on — get/set by string key over a gated entry. A
 * `CacheProvider` satisfies this via a thin adapter (do NOT force bytes through the RenderPlan-typed
 * getExact/setExact). Deliberately small so the materialize engine reuses, never forks, the cache.
 */
export interface MaterializeCachePort {
  get(key: string): Promise<MaterializeCacheEntry | undefined>;
  set(key: string, entry: MaterializeCacheEntry): Promise<void>;
}

/**
 * The canonical, order-independent encoding of a {@link MaterializeKey} prior to hashing — FIXED field
 * order so the encoding is deterministic regardless of caller key order (mirrors
 * `../cache/key.ts canonicalizeKey`). `kitVersion` joins the encoding only when present (the AI path's
 * constrained-decoding kit version), so a det/copy key is byte-stable without it.
 */
export function canonicalizeMaterializeKey(key: MaterializeKey): string {
  const canonical: Record<string, unknown> = {
    target: key.target,
    dataVersion: key.dataVersion,
    seed: key.seed,
    artifactPath: key.artifactPath,
  };
  if (key.kitVersion !== undefined) canonical.kitVersion = key.kitVersion;
  return JSON.stringify(canonical);
}

/**
 * The materialize cache storage key — sha256 over the canonical encoding (the same hashing the render
 * cache uses). Stable + order-independent over the field set; a lowercase hex digest, safe as a
 * storage-key segment. Two materializations of the same facts to DIFFERENT targets do not collide
 * because `target` is in the encoding (FR-013).
 */
export function materializeCacheKey(key: MaterializeKey): string {
  return createHash("sha256").update(canonicalizeMaterializeKey(key)).digest("hex");
}

/**
 * Probe the cache for an already-gated artifact. A MISS returns `undefined` (the driver then gathers /
 * generates / gates); a HIT returns the stored {@link MaterializedArtifact} — already gated, so the
 * driver skips generate (step 3) + eval-gate (step 4). The hot path never regenerates on a hit (FR-016).
 */
export async function probeMaterializeCache(
  cache: MaterializeCachePort,
  key: MaterializeKey,
): Promise<MaterializedArtifact | undefined> {
  // This is the L1 EXACT layer only: content-addressed by the full `(target, dataVersion, seed,
  // artifactPath)` key; same key → byte-identical artifact. It delivers "never regenerate on a hit".
  //
  // TODO(NEEDS-CLARIFICATION, spec.md Clarifications "L2 semantic cache layer — ship in v1 or defer"):
  //   the OPTIONAL L2 SEMANTIC layer (AI-path only) — reuse a prior AI generation when the MEANING of
  //   the inputs is unchanged, then RE-EVAL-GATE the recovered candidate before use (semantic
  //   equivalence is not a typecheck guarantee; data-model §8) — is NOT yet
  //   decided for v1. If shipped, it slots in HERE on an L1 miss (probe semantic → re-gate → serve);
  //   the re-gate is the driver's, never this module's. Whether v1 ships L1-only or also L2-semantic is
  //   left open.
  const entry = await cache.get(materializeCacheKey(key));
  return entry?.artifact;
}

/**
 * Store an already-gated artifact under its `(target, dataVersion, seed, artifactPath)` key. ONLY a
 * gated (eval-pass AND policy-pass) artifact is ever put — a failing artifact is never cached (FR-011).
 */
export async function putMaterializeCache(
  cache: MaterializeCachePort,
  key: MaterializeKey,
  artifact: MaterializedArtifact,
): Promise<void> {
  await cache.set(materializeCacheKey(key), { artifact });
}
