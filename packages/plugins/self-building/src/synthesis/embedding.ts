/**
 * @ever-zero/plugin-self-building — embedding.ts: the MODEL-BACKED synthesis seams.
 *
 * The clustering backend (§8.1) and the near-duplicate resolver (FR-006) both defer to "the same
 * embedder the clustering backend defers (M1)" in seams.ts. This module REALIZES that embedder and
 * the two seams it unblocks — WITHOUT vendoring a model SDK into the package (CON-001): it talks to
 * the OpenAI embeddings REST endpoint over `fetch` directly, so there is no new dependency.
 *
 *   - {@link createOpenAIEmbedder} — an {@link IntentEmbedder} that POSTs intents to
 *     `text-embedding-3-small` and CACHES each vector by its (normalized) intent string in-memory, so
 *     a clustering pass that compares the same intent many times pays for it once.
 *   - {@link createEmbeddingCosineBackend} — B1: a {@link SemanticSimilarityBackend} (`id:
 *     'embedding-cosine'`) whose `score(a,b)` is the cosine similarity of the two intents' embeddings.
 *     Drops into `clusterLedger({ similarity })` via {@link similarityFnOf} unchanged, REPLACING the
 *     token-Jaccard default so SYNONYM intents ("jobs" vs "careers") cluster together.
 *   - {@link createSemanticNearDuplicateResolver} — B2: a {@link NearDuplicateResolver} (`id:
 *     'semantic-overlap'`) that compares a proposal's intent embedding against every existing route's
 *     intent embedding and MERGES a substantial overlap into the IA-restructure path (a content gap
 *     carrying the existing route) instead of minting a thin near-duplicate URL.
 *
 * The default seams (token-Jaccard, exact-URL) stay the package's creds-free defaults — these are
 * ADDITIVE, opt-in factories a caller injects when a live embedder is available. Cosine is symmetric
 * and (given a fixed embedding model) deterministic, satisfying the `SemanticSimilarityBackend`
 * contract (symmetric + deterministic, NFR-006).
 */

import type { ContentGap, RouteManifest, RouteProposal } from '../contracts.js';
import type {
  NearDuplicateOutcome,
  NearDuplicateResolver,
  SemanticSimilarityBackend,
} from '../seams.js';

/** The OpenAI embeddings model the backend uses (small + cheap; 1536-dim). */
export const DEFAULT_EMBEDDING_MODEL = 'text-embedding-3-small';

/** The OpenAI embeddings REST endpoint (talked to over `fetch`, no SDK — CON-001). */
export const OPENAI_EMBEDDINGS_URL = 'https://api.openai.com/v1/embeddings';

/**
 * An injected embedder: turn an intent string into a numeric vector. The model-backed default
 * ({@link createOpenAIEmbedder}) caches by intent so repeated comparisons in one pass cost one call;
 * a test can inject a deterministic fake of this exact shape with no network.
 */
export interface IntentEmbedder {
  /** Stable id for provenance / cache keys. */
  readonly id: string;
  /** Embed ONE intent into a vector (cached by intent string in the default impl). */
  embed(intent: string): Promise<readonly number[]>;
  /**
   * Embed MANY intents at once (a single batched request in the default impl). Order-preserving:
   * `result[i]` is the vector for `intents[i]`. Defaults can delegate to {@link embed}.
   */
  embedMany(intents: readonly string[]): Promise<ReadonlyArray<readonly number[]>>;
}

/** Options for the OpenAI-backed embedder ({@link createOpenAIEmbedder}). */
export interface OpenAIEmbedderOptions {
  /** The API key. Default: `process.env.OPENAI_API_KEY`. REQUIRED (throws if absent at call time). */
  apiKey?: string;
  /** The embeddings model. Default {@link DEFAULT_EMBEDDING_MODEL} (`text-embedding-3-small`). */
  model?: string;
  /** The REST endpoint. Default {@link OPENAI_EMBEDDINGS_URL}. */
  endpoint?: string;
  /** Injected `fetch` (default global `fetch`) — lets a test stub the transport with no network. */
  fetchImpl?: typeof fetch;
}

/** A minimal shape of the OpenAI embeddings response we read. */
interface EmbeddingResponse {
  data?: Array<{ embedding: number[]; index?: number }>;
  error?: { message?: string };
}

/**
 * Build a REAL, creds-using {@link IntentEmbedder} backed by the OpenAI embeddings REST API. It POSTs
 * over `fetch` (no SDK dependency — CON-001) and CACHES every vector by its (trimmed) intent string
 * in-memory for the embedder's lifetime, so a clustering/near-dup pass that compares the same intent
 * many times only embeds it once. A batched {@link IntentEmbedder.embedMany} sends the uncached
 * intents in ONE request.
 *
 * Throws if no API key is resolvable at call time (the live tests gate on `hasCred` so this never
 * fires in a creds-free run; the default seams remain token-Jaccard / exact-URL).
 */
export function createOpenAIEmbedder(options: OpenAIEmbedderOptions = {}): IntentEmbedder {
  const model = options.model ?? DEFAULT_EMBEDDING_MODEL;
  const endpoint = options.endpoint ?? OPENAI_EMBEDDINGS_URL;
  const doFetch = options.fetchImpl ?? fetch;
  const cache = new Map<string, readonly number[]>();
  const key = (intent: string): string => intent.trim();

  function resolveKey(): string {
    const k = options.apiKey ?? process.env.OPENAI_API_KEY;
    if (!k) throw new Error('createOpenAIEmbedder: no OPENAI_API_KEY available');
    return k;
  }

  async function request(inputs: readonly string[]): Promise<readonly (readonly number[])[]> {
    const res = await doFetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${resolveKey()}`,
      },
      body: JSON.stringify({ model, input: inputs }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`OpenAI embeddings ${res.status}: ${text.slice(0, 200)}`);
    }
    const json = (await res.json()) as EmbeddingResponse;
    if (!json.data || json.data.length !== inputs.length) {
      throw new Error(`OpenAI embeddings: malformed response (${json.error?.message ?? 'no data'})`);
    }
    // The API returns data with an `index` field; sort by it to be order-safe before stripping.
    const ordered = [...json.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    return ordered.map((d) => d.embedding);
  }

  async function embedMany(intents: readonly string[]): Promise<ReadonlyArray<readonly number[]>> {
    const missing: string[] = [];
    for (const intent of intents) {
      const k = key(intent);
      if (!cache.has(k)) missing.push(intent);
    }
    if (missing.length > 0) {
      // De-dup the missing set so an intent repeated in the batch is embedded once.
      const uniqueMissing = [...new Set(missing.map(key))];
      const vectors = await request(uniqueMissing);
      uniqueMissing.forEach((k, i) => cache.set(k, vectors[i] as readonly number[]));
    }
    return intents.map((intent) => cache.get(key(intent)) as readonly number[]);
  }

  async function embed(intent: string): Promise<readonly number[]> {
    const [v] = await embedMany([intent]);
    return v as readonly number[];
  }

  return { id: `openai:${model}`, embed, embedMany };
}

/** Cosine similarity of two equal-length numeric vectors, clamped into [0,1]. */
export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] as number;
    const y = b[i] as number;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  if (na === 0 || nb === 0) return 0;
  const cos = dot / (Math.sqrt(na) * Math.sqrt(nb));
  // Cosine of two same-direction unit-ish vectors is in [-1,1]; clamp to the [0,1] the seam promises
  // (an opposed/orthogonal intent pair is "not similar" = 0, never a negative score).
  return Math.min(1, Math.max(0, cos));
}

/**
 * The default join threshold for the embedding-cosine clusterer. text-embedding-3-small puts
 * UNRELATED short intents around cosine ~0.1–0.3 and SYNONYMS ("jobs" / "careers") well above 0.5,
 * so 0.45 cleanly separates synonyms-cluster from unrelated-stay-apart while staying below the
 * token-Jaccard default's 0.5 (synonyms share NO tokens, so Jaccard scores them 0 — exactly the
 * behavior B1 fixes).
 */
export const DEFAULT_COSINE_CLUSTER_THRESHOLD = 0.45;

/**
 * B1 — build the EMBEDDING-COSINE clustering backend (`id: 'embedding-cosine'`). Its `score(a,b)` is
 * the cosine similarity of the two intents' embeddings (vectors cached by the injected embedder), so
 * SYNONYM intents that share no tokens still score similar — exactly what the token-Jaccard default
 * cannot do. Wire it via {@link similarityFnOf} into `clusterLedger({ similarity })` to REPLACE the
 * default.
 *
 * NOTE: the `SemanticSimilarityBackend.score` contract is SYNCHRONOUS (the clusterer calls it inline),
 * but embedding is async. To honor the sync contract without changing the clusterer, this backend
 * REQUIRES the intents it will compare to be embedded first — call {@link warm} (or the embedder's
 * `embedMany`) over the ledger's intents BEFORE clustering. `score` then reads cached vectors
 * synchronously; an un-warmed intent scores 0 (treated as "not similar", fail-safe). The async
 * {@link scoreAsync} is offered for callers that compare pairs ad hoc.
 */
export interface EmbeddingCosineBackend extends SemanticSimilarityBackend {
  /** Pre-embed (and cache) a set of intents so synchronous {@link SemanticSimilarityBackend.score} hits. */
  warm(intents: readonly string[]): Promise<void>;
  /** Async cosine for ad-hoc pair comparison (embeds on demand). */
  scoreAsync(a: string, b: string): Promise<number>;
}

/**
 * @param embedder the intent embedder (live: {@link createOpenAIEmbedder}; test: a deterministic fake)
 */
export function createEmbeddingCosineBackend(embedder: IntentEmbedder): EmbeddingCosineBackend {
  // A synchronous mirror of the embedder's cache so `score` (sync) can read warmed vectors.
  const vectors = new Map<string, readonly number[]>();
  const key = (intent: string): string => intent.trim();

  async function warm(intents: readonly string[]): Promise<void> {
    const need = intents.filter((i) => !vectors.has(key(i)));
    if (need.length === 0) return;
    const embedded = await embedder.embedMany(need);
    need.forEach((intent, i) => vectors.set(key(intent), embedded[i] as readonly number[]));
  }

  function score(a: string, b: string): number {
    const va = vectors.get(key(a));
    const vb = vectors.get(key(b));
    // Un-warmed intents are "not yet known to be similar" — fail safe to 0 (keeps them apart) rather
    // than throwing inside the synchronous clusterer.
    if (!va || !vb) return 0;
    return cosineSimilarity(va, vb);
  }

  async function scoreAsync(a: string, b: string): Promise<number> {
    await warm([a, b]);
    return score(a, b);
  }

  return { id: 'embedding-cosine', score, warm, scoreAsync };
}

/**
 * The default cosine overlap above which a proposal is treated as a near-duplicate of a route.
 * Calibrated against `text-embedding-3-small` on real intents: a near-PARAPHRASE
 * ("remote react jobs" / "react jobs that are remote") measures ~0.78 and a merely-RELATED but
 * distinct intent ("remote react jobs" / "remote python jobs") measures ~0.62 — so 0.74 merges true
 * near-duplicates while leaving distinct same-domain intents as their own routes.
 */
export const DEFAULT_NEAR_DUPLICATE_THRESHOLD = 0.74;

/** Options for the semantic near-duplicate resolver ({@link createSemanticNearDuplicateResolver}). */
export interface SemanticNearDuplicateOptions {
  /**
   * Minimum cosine between a proposal's intent and an existing route's intent to call it a duplicate
   * (merge to IA-restructure rather than mint a new URL). Default {@link DEFAULT_NEAR_DUPLICATE_THRESHOLD}
   * (0.74) — near-paraphrases ("remote react jobs" / "react jobs that are remote", live cosine ~0.78)
   * clear it; merely related intents ("remote react jobs" / "remote python jobs", ~0.62) do not.
   */
  threshold?: number;
}

/**
 * B2 — build the SEMANTIC near-duplicate resolver (`id: 'semantic-overlap'`). For each existing route
 * in the manifest it compares the proposal's intent embedding against the route's intent embedding;
 * if any clears the threshold it returns a `duplicate` outcome — a content gap carrying the existing
 * route's URL as the exemplar, MERGING the substantial overlap into the IA-restructure path instead
 * of minting a thin near-duplicate page (FR-006). Otherwise the proposal is `novel`.
 *
 * Because `NearDuplicateResolver.resolve` is SYNCHRONOUS, the resolver must have the proposal's and
 * the routes' intents pre-embedded. Call {@link SemanticNearDuplicateResolver.warm} over the manifest
 * route intents (and the proposal intent) before `resolve` — a cluster pass does this once per turn.
 * An un-warmed comparison scores 0 (fail-safe: treated as NOT a duplicate, so the proposal proceeds —
 * never silently dropped).
 *
 * @param embedder the intent embedder (shared with the B1 cosine backend — "reuse B1's embedder")
 * @param options  the duplicate threshold (default {@link DEFAULT_NEAR_DUPLICATE_THRESHOLD})
 */
export interface SemanticNearDuplicateResolver extends NearDuplicateResolver {
  /** Pre-embed the proposal + route intents so synchronous {@link NearDuplicateResolver.resolve} hits. */
  warm(intents: readonly string[]): Promise<void>;
  /** Async convenience: warm the proposal + manifest intents, then resolve. */
  resolveAsync(
    proposal: RouteProposal,
    manifest: RouteManifest | undefined,
  ): Promise<NearDuplicateOutcome>;
}

export function createSemanticNearDuplicateResolver(
  embedder: IntentEmbedder,
  options: SemanticNearDuplicateOptions = {},
): SemanticNearDuplicateResolver {
  const threshold = Number.isFinite(options.threshold as number)
    ? Math.min(1, Math.max(0, options.threshold as number))
    : DEFAULT_NEAR_DUPLICATE_THRESHOLD;
  const cosine = createEmbeddingCosineBackend(embedder);

  function manifestIntents(manifest: RouteManifest | undefined): string[] {
    return (manifest?.routes ?? [])
      .filter((r) => r.status === 'active')
      .map((r) => r.intent);
  }

  async function warm(intents: readonly string[]): Promise<void> {
    await cosine.warm(intents);
  }

  function resolve(proposal: RouteProposal, manifest: RouteManifest | undefined): NearDuplicateOutcome {
    const routes = (manifest?.routes ?? []).filter((r) => r.status === 'active');
    let best: { url: string; intent: string; sim: number } | undefined;
    for (const route of routes) {
      // An exact-URL collision is unambiguously a duplicate regardless of embedding (keep the
      // default's guarantee). Otherwise fall back to the cosine overlap of the two intents.
      const sim = route.url === proposal.url ? 1 : cosine.score(proposal.intent, route.intent);
      if (!best || sim > best.sim) best = { url: route.url, intent: route.intent, sim };
    }
    if (!best || best.sim < threshold) return { kind: 'novel', proposal };
    const gap: ContentGap = {
      intent: proposal.intent,
      demand: proposal.sourceCluster.weight,
      // The demand is real; the page would be a near-duplicate, so it merges into the existing route's
      // IA rather than becoming a thin new page. Surface WHICH route it merged into for the operator.
      reason: 'no-backing-data',
      exemplars: [
        `semantic-overlap-with:${best.url}`,
        `cosine:${best.sim.toFixed(3)}`,
      ],
    };
    return { kind: 'duplicate', gap };
  }

  async function resolveAsync(
    proposal: RouteProposal,
    manifest: RouteManifest | undefined,
  ): Promise<NearDuplicateOutcome> {
    await warm([proposal.intent, ...manifestIntents(manifest)]);
    return resolve(proposal, manifest);
  }

  return { id: 'semantic-overlap', resolve, warm, resolveAsync };
}
