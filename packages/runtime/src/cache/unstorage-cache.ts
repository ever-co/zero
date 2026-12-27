/**
 * The default two-layer CacheProvider, backed by `unstorage` (UnJS) — Appendix L.4, §10.
 *
 * `unstorage` gives ONE KV API across memory / FS / Redis / CF-KV, so the L1 exact layer is
 * portable across deploy targets without the runtime knowing the driver (the driver itself is
 * feature 010). This module supplies a working DEFAULT (memory driver) so the runtime is usable
 * out of the box and the quickstart's "in-memory unstorage" cache is real, not a stub.
 *
 * L1 (exact) is backed by unstorage directly. L2 (semantic) needs a vector index, which unstorage
 * does NOT provide; we implement a small in-process cosine-similarity index over stored embeddings
 * as the portable default, scoped by (namespace, dataVersion) so a semantic entry never outlives
 * its data (FR-023). A production deployment swaps in a real vector store behind the same contract.
 *
 * NOTE: `unstorage` is a generic UnJS KV library, not the vendor of a swappable capability — using
 * it here does NOT bake a vendor into the runtime (Constitution P8): the CacheProvider INTERFACE is
 * the swap point, and this is just one implementation of it.
 *
 * Grounding: §10 (two layers, invalidation, data-version scoping), Appendix L.4. Nothing invented.
 */

import { createStorage, type Storage } from "unstorage";
import type { CacheProvider, SemanticMatch } from "../providers.js";
import type { RenderPlan } from "../types.js";

interface ExactEntry {
  plan: RenderPlan;
  tags: string[];
  expiresAt?: number; // epoch ms; undefined = no TTL
}

interface SemanticEntry {
  embedding: number[];
  /** Pre-computed Euclidean norm of {@link embedding}, cached so search never re-derives it. */
  norm: number;
  plan: RenderPlan;
  namespace: string;
  dataVersion: string;
  tags: string[];
}

/** The Euclidean (L2) norm of a vector — `sqrt(Σ vᵢ²)`. */
function vectorNorm(v: number[]): number {
  let sum = 0;
  for (let i = 0; i < v.length; i++) {
    const x = v[i] ?? 0;
    sum += x * x;
  }
  return Math.sqrt(sum);
}

/**
 * Cosine similarity in [-1,1]; clamped to [0,1] for the threshold comparison (§10).
 *
 * The norms are passed in (pre-computed once per vector) so a repeated query against many indexed
 * entries does not re-derive the same norms on every comparison.
 */
function cosineWithNorms(a: number[], aNorm: number, b: number[], bNorm: number): number {
  if (aNorm === 0 || bNorm === 0) return 0;
  const n = Math.min(a.length, b.length);
  let dot = 0;
  for (let i = 0; i < n; i++) {
    dot += (a[i] ?? 0) * (b[i] ?? 0);
  }
  const sim = dot / (aNorm * bNorm);
  return Math.max(0, Math.min(1, sim));
}

/**
 * Cosine similarity in [-1,1]; clamped to [0,1] for the threshold comparison (§10).
 * Retained as a standalone helper for callers/tests that compare two raw vectors directly.
 */
function cosine(a: number[], b: number[]): number {
  return cosineWithNorms(a, vectorNorm(a), b, vectorNorm(b));
}

/**
 * A two-layer CacheProvider over an unstorage instance (L1) + an in-process vector index (L2).
 * Pass a configured `Storage` to use FS/Redis/CF-KV; omit it for the in-memory default.
 */
export class UnstorageCacheProvider implements CacheProvider {
  private readonly l1: Storage<ExactEntry>;
  /** L2 vector index — a portable default; production swaps a real vector store behind the contract. */
  private readonly l2 = new Map<string, SemanticEntry>();
  private l2Seq = 0;

  constructor(storage?: Storage) {
    // `unstorage` is untyped at the value level; narrow the typed view to ExactEntry so the L1
    // read/write paths need no per-call casts.
    this.l1 = (storage ?? createStorage()) as Storage<ExactEntry>;
  }

  // --- L1: exact KV over unstorage ---

  async getExact(storageKey: string): Promise<RenderPlan | undefined> {
    const entry = await this.l1.getItem(storageKey);
    if (!entry) return undefined;
    if (entry.expiresAt !== undefined && Date.now() >= entry.expiresAt) {
      await this.l1.removeItem(storageKey);
      return undefined;
    }
    return entry.plan;
  }

  async setExact(
    storageKey: string,
    plan: RenderPlan,
    opts?: { ttlSeconds?: number; tags?: string[] },
  ): Promise<void> {
    const entry: ExactEntry = { plan, tags: opts?.tags ?? [] };
    if (opts?.ttlSeconds !== undefined) entry.expiresAt = Date.now() + opts.ttlSeconds * 1000;
    await this.l1.setItem(storageKey, entry);
  }

  async removeExact(storageKey: string): Promise<void> {
    await this.l1.removeItem(storageKey);
  }

  // --- L2: semantic vector search (the portable in-process default) ---

  async searchSemantic(
    embedding: number[],
    opts: { namespace: string; dataVersion: string; minSimilarity: number },
  ): Promise<SemanticMatch | undefined> {
    let best: SemanticMatch | undefined;
    // Compute the query norm ONCE rather than per indexed entry. A zero-norm query yields a
    // similarity of 0 for every entry (via cosineWithNorms), preserving the prior behaviour.
    const queryNorm = vectorNorm(embedding);
    for (const [storageKey, entry] of this.l2) {
      // FR-023: a semantic entry MUST share the request's dataVersion exactly, and stay in-namespace.
      if (entry.namespace !== opts.namespace || entry.dataVersion !== opts.dataVersion) continue;
      const similarity = cosineWithNorms(embedding, queryNorm, entry.embedding, entry.norm);
      if (similarity >= opts.minSimilarity && (!best || similarity > best.similarity)) {
        best = { storageKey, plan: entry.plan, similarity, dataVersion: entry.dataVersion };
      }
    }
    return best;
  }

  async indexSemantic(
    embedding: number[],
    plan: RenderPlan,
    opts: { namespace: string; dataVersion: string; tags?: string[] },
  ): Promise<void> {
    const storageKey = `l2:${opts.namespace}:${this.l2Seq++}`;
    this.l2.set(storageKey, {
      embedding,
      norm: vectorNorm(embedding),
      plan,
      namespace: opts.namespace,
      dataVersion: opts.dataVersion,
      tags: opts.tags ?? [],
    });
  }

  // --- Invalidation (§10) ---

  async invalidateTags(tags: string[]): Promise<number> {
    const tagSet = new Set(tags);
    if (tagSet.size === 0) return 0;
    let count = 0;

    // L1: scan keys, drop any entry carrying a matching tag.
    for (const key of await this.l1.getKeys()) {
      const entry = await this.l1.getItem(key);
      if (entry && entry.tags.some((t) => tagSet.has(t))) {
        await this.l1.removeItem(key);
        count++;
      }
    }

    // L2: drop any vector entry carrying a matching tag.
    for (const [key, entry] of this.l2) {
      if (entry.tags.some((t) => tagSet.has(t))) {
        this.l2.delete(key);
        count++;
      }
    }
    return count;
  }

  async clearAll(): Promise<number> {
    const keys = await this.l1.getKeys();
    const count = keys.length + this.l2.size;
    await this.l1.clear();
    this.l2.clear();
    return count;
  }
}

/** Convenience: build the default in-memory two-layer cache (the quickstart's stub cache). */
export function createDefaultCache(storage?: Storage): CacheProvider {
  return new UnstorageCacheProvider(storage);
}

// `cosine` is retained for internal/test reuse and to preserve the prior helper surface.
export { cosine as cosineSimilarity };
