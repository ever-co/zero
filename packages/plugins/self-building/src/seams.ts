/**
 * @ever-zero/plugin-self-building — the spec-OPEN synthesis swap-points, as TYPED extension points.
 *
 * spec-028 carries five `[NEEDS CLARIFICATION]` / model-assisted decision points that the offline
 * pipeline must keep PLUGGABLE without committing to a vendor (CON-001) or a governance value the
 * spec hasn't fixed yet. Previously these lived as prose `TODO(M1/M2)` comments; here they are REAL
 * typed extension points — each is an interface PLUS a deterministic, embedding-free, vendor-free
 * DEFAULT adapter that the pipeline uses out of the box. A model-backed / live-infra adapter slots in
 * behind the SAME interface, so wiring one in never changes the pipeline's shape or output types.
 *
 * The four realized seams (with their deterministic defaults shipped here):
 *   1. {@link SemanticSimilarityBackend} — the clustering backend (token-Jaccard default; the
 *      embedding-cosine backend is REALIZED ({@link createEmbeddingCosineBackend}, synthesis/embedding.ts) but opt-in — deferred as default: it needs a live injected embedder (CON-001), so
 *      token-Jaccard stays the creds-free default).
 *   2. {@link NearDuplicateResolver} — near-duplicate reconciliation at propose time (exact-URL
 *      collision default; the semantic-overlap resolver is REALIZED
 *      ({@link createSemanticNearDuplicateResolver}, synthesis/embedding.ts) but opt-in —
 *      deferred as default: it needs the live embedder (CON-001), so exact-URL stays the creds-free
 *      default).
 *   3. {@link IndexingPromotionPolicy} — noindex-until-threshold then promote into the sitemap
 *      (conservative "synthesized routes start noindex" default). The engagement-driven PROMOTER is
 *      now REALIZED + creds-free: {@link createEngagementThresholdPolicy} / {@link promoteManifestIndexing}
 *      score the {@link RouteEngagement} signal the CALLER supplies (no model, no durable store
 *      vendored — that store is the caller's seam, CON-001).
 *   4. {@link ManifestWriter} — PR-vs-direct write in reviewed-pr mode (an in-memory direct writer is
 *      the default). The filesystem/git-level writer is now REALIZED + creds-free:
 *      {@link createFsManifestWriter} lays out the §14 `.ever/` data — `autonomous` ⇒ direct write to
 *      `.ever/routes/manifest.json`; `reviewed-pr` ⇒ stage an un-merged `.ever/proposals/*.json` (the
 *      reviewable PR diff) without advancing the active manifest. The live-Git-creds PR-OPENING writer
 *      (`id: 'git-pull-request'`) stays the TODO(M2) seam behind this same interface.
 *
 * The fifth open point — the self-improvement LOOP-STAGE kernel point (genesis + synthesis as
 * scheduled loop stages) — is now REALIZED creds-free as {@link LoopStage} via `synthesisLoopStage`
 * (pipeline.ts); the kernel can register + drive it directly. Its typed-registration migration to a
 * future kernel surface (013) is a registration change only — the stage's shape does not change.
 *
 * See docs/specs/028-self-building-routes/{spec.md, research.md, contracts/synthesis-gate.policy.md}.
 */

import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { definePoint } from '@ever-zero/plugin';
import type { ExtensionPoint } from '@ever-zero/plugin';

import type {
  ContentGap,
  RouteManifest,
  RouteManifestEntry,
  RouteProposal,
} from './contracts.js';
import { jaccardSimilarity } from './synthesis/cluster.js';

/* ------------------------------------------------------------------ 1. clustering backend */

/**
 * The semantic-similarity backend behind clustering (FR-004, §8.1). `score(a,b)` returns a
 * similarity in [0,1] over two ALREADY-NORMALIZED intents. The deterministic default is token
 * Jaccard; an embedding-cosine backend is the swappable extension.
 */
export interface SemanticSimilarityBackend {
  /** Stable id for provenance/cache keys (the determinism key includes it). */
  readonly id: string;
  /** Similarity in [0,1] between two normalized intents. MUST be symmetric + deterministic. */
  score(a: string, b: string): number;
}

/** The deterministic, embedding-free default clustering backend (token Jaccard, NFR-006). */
export const tokenJaccardBackend: SemanticSimilarityBackend = {
  id: 'token-jaccard',
  score: jaccardSimilarity,
};

/**
 * Adapt a {@link SemanticSimilarityBackend} into the `SimilarityFn` the clusterer already accepts.
 * This is the bridge that lets a richer backend drop into `clusterLedger({ similarity })` unchanged.
 *
 * REALIZED (opt-in + creds-gated): the embedding-cosine backend (`id: 'embedding-cosine'`) is now
 *   built — `createEmbeddingCosineBackend(embedder)` in `synthesis/embedding.ts`, whose `score` is
 *   cosine over OpenAI `text-embedding-3-small` vectors (cached by intent string). It needs an injected
 *   embedder (`createOpenAIEmbedder`, fetch to the REST API — no SDK vendored, CON-001), so it stays an
 *   ADDITIVE, opt-in seam a caller wires in when a live key is present; the token-Jaccard default above
 *   remains the package's creds-free default. Drop it in via `similarityFnOf(backend)` unchanged.
 */
export function similarityFnOf(backend: SemanticSimilarityBackend): (a: string, b: string) => number {
  return (a, b) => backend.score(a, b);
}

/* ----------------------------------------------------------- 1b. warmable model-backed seams */

/**
 * A seam that must PRE-EMBED a set of intents before its SYNCHRONOUS scoring call hits (the
 * embedding-cosine backend / the semantic near-duplicate resolver both expose this — embedding is
 * async, but `SemanticSimilarityBackend.score` / `NearDuplicateResolver.resolve` are sync, so the
 * intents have to be embedded first). The deterministic floor seams (token-Jaccard, exact-URL) carry
 * NO `warm`, so {@link isWarmable} is false for them and they need no pre-pass (CON-001/NFR-006).
 */
export interface Warmable {
  /** Pre-embed (and cache) `intents` so the seam's synchronous scoring call reads warmed vectors. */
  warm(intents: readonly string[]): Promise<void>;
}

/** True when `seam` is a model-backed {@link Warmable} (it exposes an async `warm(intents)`). */
export function isWarmable(seam: unknown): seam is Warmable {
  return (
    typeof seam === 'object' &&
    seam !== null &&
    typeof (seam as { warm?: unknown }).warm === 'function'
  );
}

/**
 * Pre-embed `intents` THROUGH a possibly-warmable seam, a no-op for the deterministic floor seams.
 * This is the bridge the offline pass calls BEFORE its synchronous cluster/propose step so an opt-in
 * embedding seam (B1 {@link createEmbeddingCosineBackend} / B2 {@link createSemanticNearDuplicateResolver},
 * both warmable) actually has its vectors ready — an un-warmed embedding seam fail-safes to 0 (treated
 * as "not similar"), which would otherwise silently neuter the opt-in upgrade. The token-Jaccard /
 * exact-URL defaults are NOT warmable, so this returns immediately and the creds-free floor is
 * unchanged. Empty/duplicate intents are harmless (the seam de-dups + caches).
 *
 * @param seam    the similarity backend or near-duplicate resolver the pass will use
 * @param intents the intents the synchronous step will compare (the ledger's / the proposal+routes')
 */
export async function warmSeam(seam: unknown, intents: readonly string[]): Promise<void> {
  if (isWarmable(seam)) await seam.warm(intents);
}

/* --------------------------------------------------------------- 2. near-duplicate resolver */

/** What the resolver decided for a viable proposal against the current manifest. */
export type NearDuplicateOutcome =
  | { kind: 'novel'; proposal: RouteProposal } // no overlap — propose as-is
  | { kind: 'duplicate'; gap: ContentGap }; // overlaps an existing route — record, don't re-propose

/**
 * Reconcile a freshly-built proposal against the committed manifest (spec edge case, FR-006 / the
 * `[NEEDS CLARIFICATION]` on near-duplicate handling). The default resolves EXACT-URL collisions;
 * a semantic-overlap resolver is the extension.
 */
export interface NearDuplicateResolver {
  readonly id: string;
  resolve(proposal: RouteProposal, manifest: RouteManifest | undefined): NearDuplicateOutcome;
}

/** The deterministic default: only an EXACT active-URL collision is a duplicate (today's behavior). */
export const exactUrlResolver: NearDuplicateResolver = {
  id: 'exact-url',
  resolve(proposal, manifest) {
    // Tolerate a malformed/partial manifest (missing `routes`) — treat it as "no collision".
    const collides = (manifest?.routes ?? []).some(
      (r) => r.url === proposal.url && r.status === 'active',
    );
    if (!collides) return { kind: 'novel', proposal };
    return {
      kind: 'duplicate',
      gap: {
        intent: proposal.intent,
        demand: proposal.sourceCluster.weight,
        // Not a data gap per se — recorded so the URL overlap is visible to the operator.
        reason: 'no-backing-data',
        exemplars: ['url-collision-with-existing-route'],
      },
    };
  },
};

/**
 * REALIZED (B2, opt-in + creds-gated): the semantic near-duplicate resolver (`id: 'semantic-overlap'`)
 *   is now built — `createSemanticNearDuplicateResolver(embedder)` in `synthesis/embedding.ts`. It
 *   compares a proposal's intent embedding against every active route's intent embedding (REUSING B1's
 *   embedder) and MERGES a substantial cosine overlap into the IA-restructure path — a content gap
 *   carrying the existing route's URL — instead of minting a thin near-duplicate page. It stays an
 *   ADDITIVE, opt-in seam (it needs the live embedder); the exact-URL default above stays the package's
 *   creds-free default for `nearDuplicate`.
 */

/* -------------------------------------------------------------- 3. indexing-promotion policy */

/** A coarse, durable signal a synthesized route may accrue before it earns sitemap promotion. */
export interface RouteEngagement {
  /** organic impressions/clicks since the route was committed (0 for a brand-new route). */
  engagement?: number;
  /** the route's latest faithfulness eval, if re-scored since creation. */
  faithfulness?: number;
}

/**
 * Decide a synthesized route's `indexing` state (the spec's open "noindex-until-threshold then
 * promote into the sitemap" question, FR-008/§14). The default is the conservative reading —
 * synthesized routes START `noindex`; an engagement-driven promoter is the extension.
 */
export interface IndexingPromotionPolicy {
  readonly id: string;
  /** Indexing state for a freshly-committed synthesized route. */
  indexingForNew(): 'index' | 'noindex';
  /** Re-evaluate an existing synthesized route given accrued signal (promotion is a later change). */
  promote(entry: RouteManifestEntry, signal: RouteEngagement): 'index' | 'noindex';
}

/**
 * The conservative default: a synthesized route is born `noindex` and is NOT auto-promoted (a human
 * or a later gated shape-change promotes it). Authored/genesis routes keep their own indexing.
 *
 * The engagement-driven promoter that flips `noindex → index` once a route clears a durable
 * engagement/eval threshold is realized below as {@link createEngagementThresholdPolicy} /
 * {@link engagementThresholdPolicy} — it is creds-free (it scores the {@link RouteEngagement} signal
 * the CALLER supplies; the durable signal store is the caller's seam, not vendored here, CON-001).
 */
export const noindexUntilThresholdPolicy: IndexingPromotionPolicy = {
  id: 'noindex-until-threshold',
  indexingForNew: () => 'noindex',
  promote: (entry) => entry.indexing ?? 'noindex',
};

/** Thresholds the engagement-driven promoter clears before flipping a route `noindex → index`. */
export interface EngagementThreshold {
  /**
   * Minimum accrued organic engagement (impressions/clicks) a synthesized route must have before it
   * earns sitemap promotion. Default {@link DEFAULT_PROMOTION_ENGAGEMENT} (10).
   */
  minEngagement?: number;
  /**
   * Minimum re-scored faithfulness a route must STILL hold to be promoted (a route that regressed
   * below this is held at `noindex` even if it has engagement). Default
   * {@link DEFAULT_PROMOTION_FAITHFULNESS} (0.8 — the route-creation bar).
   */
  minFaithfulness?: number;
}

/** The default engagement floor a route clears before earning sitemap promotion. */
export const DEFAULT_PROMOTION_ENGAGEMENT = 10;
/** The default re-scored-faithfulness floor a route must still hold to be promoted. */
export const DEFAULT_PROMOTION_FAITHFULNESS = 0.8;

/**
 * Build the engagement-driven indexing-promotion policy (`id: 'engagement-threshold'`). This
 * REALIZES the engagement-driven sitemap promotion the conservative default deferred to M2:
 * `indexingForNew` still returns `noindex` (a fresh
 * synthesized route is born unindexed, the conservative reading), but `promote` flips an existing
 * synthesized route `noindex → index` ONCE it clears BOTH the engagement floor AND still holds its
 * faithfulness — and NEVER demotes (a promotion is durable; a regression is handled by a gated
 * shape-change, not by silently dropping the route out of the sitemap).
 *
 * Creds-free + deterministic (NFR-006): it reads the {@link RouteEngagement} the caller passes —
 * the durable per-route engagement signal store (the traffic rollup over time) is the caller's seam,
 * which this package consumes rather than vendors (CON-001). Missing/partial signal ⇒ stays `noindex`.
 *
 * @param threshold the engagement + faithfulness floors (default {@link DEFAULT_PROMOTION_ENGAGEMENT}
 *                  / {@link DEFAULT_PROMOTION_FAITHFULNESS})
 */
export function createEngagementThresholdPolicy(
  threshold: EngagementThreshold = {},
): IndexingPromotionPolicy {
  const minEngagement = Number.isFinite(threshold.minEngagement as number)
    ? Math.max(0, threshold.minEngagement as number)
    : DEFAULT_PROMOTION_ENGAGEMENT;
  const minFaithfulness = Number.isFinite(threshold.minFaithfulness as number)
    ? Math.min(1, Math.max(0, threshold.minFaithfulness as number))
    : DEFAULT_PROMOTION_FAITHFULNESS;
  return {
    id: 'engagement-threshold',
    indexingForNew: () => 'noindex',
    promote(entry, signal) {
      const current = entry.indexing ?? 'noindex';
      // Already indexed → durable; never demote here (a regression is a gated shape-change).
      if (current === 'index') return 'index';
      const engagement = Number.isFinite(signal.engagement as number)
        ? (signal.engagement as number)
        : 0;
      // Faithfulness is OPTIONAL signal: if unscored since creation, treat it as still-at-bar so a
      // route that has earned the engagement is not held back purely for lack of a re-score.
      const faithfulness = Number.isFinite(signal.faithfulness as number)
        ? (signal.faithfulness as number)
        : minFaithfulness;
      const earned = engagement >= minEngagement && faithfulness >= minFaithfulness;
      return earned ? 'index' : 'noindex';
    },
  };
}

/** The engagement-driven promoter at its default thresholds (10 engagement, 0.8 faithfulness). */
export const engagementThresholdPolicy: IndexingPromotionPolicy = createEngagementThresholdPolicy();

/**
 * Build the PROBATION indexing-promotion policy (`id: 'probation'`) for the route-creation mode
 * `'probation'` (synthesis-gate.policy.md §3, FR-008/§14). A
 * route created under probation SERVES immediately but is born `noindex` and MONITORED — it is held
 * OUT of the sitemap until it proves out, then PROMOTED `noindex → index`.
 *
 * It is the engagement-driven promoter under a probation-specific identity + window: `indexingForNew`
 * returns `noindex` (born on probation), and `promote` graduates the route once it clears the
 * probation engagement window (`minEngagement`, the configurable probation criteria) while still
 * holding its faithfulness — and NEVER demotes (graduation is durable; a regression is a gated
 * shape-change, not a silent sitemap drop). Creds-free + deterministic: it scores the
 * {@link RouteEngagement} the caller supplies; the durable signal store is the caller's seam (CON-001).
 *
 * @param threshold the probation engagement + faithfulness floors (default
 *                  {@link DEFAULT_PROMOTION_ENGAGEMENT} / {@link DEFAULT_PROMOTION_FAITHFULNESS})
 */
export function createProbationIndexingPolicy(
  threshold: EngagementThreshold = {},
): IndexingPromotionPolicy {
  const inner = createEngagementThresholdPolicy(threshold);
  // Same born-noindex + engagement-graduation semantics, surfaced under the probation id so the
  // committed `.ever/` diff records WHY a synthesized route is unindexed (it is on probation).
  return {
    id: 'probation',
    indexingForNew: inner.indexingForNew,
    promote: inner.promote,
  };
}

/** The probation indexing policy at its default window (10 engagement, 0.8 faithfulness). */
export const probationIndexingPolicy: IndexingPromotionPolicy = createProbationIndexingPolicy();

/**
 * Apply an {@link IndexingPromotionPolicy} across a manifest's SYNTHESIZED routes, flipping each one
 * whose accrued engagement signal clears the policy's bar from `noindex → index`. Pure + deterministic
 * (returns a NEW manifest, never mutates the input); authored/genesis routes and routes the policy
 * leaves unchanged are passed through untouched. The promotion itself is a reviewable `.ever/` data
 * diff — the realized "noindex-until-threshold then promote into the sitemap" loop step (028, §14).
 *
 * @param manifest the current route manifest
 * @param signals  per-URL accrued engagement (the durable traffic rollup the caller owns)
 * @param policy   the promotion policy (default {@link engagementThresholdPolicy})
 * @param version  the version stamp for the new manifest (default: the input's version)
 */
export function promoteManifestIndexing(
  manifest: RouteManifest,
  signals: ReadonlyMap<string, RouteEngagement> | Record<string, RouteEngagement>,
  policy: IndexingPromotionPolicy = engagementThresholdPolicy,
  version?: string,
): RouteManifest {
  const lookup = (url: string): RouteEngagement => {
    if (signals instanceof Map) return signals.get(url) ?? {};
    return (signals as Record<string, RouteEngagement>)[url] ?? {};
  };
  const routes = (manifest.routes ?? []).map((entry) => {
    // Only synthesized routes participate in the loop's noindex-until-threshold promotion.
    if (entry.origin !== 'synthesis') return entry;
    const next = policy.promote(entry, lookup(entry.url));
    return next === (entry.indexing ?? 'noindex') ? entry : { ...entry, indexing: next };
  });
  return { version: version ?? manifest.version, routes };
}

/* ------------------------------------------------------------------- 4. manifest writer */

/** The store surface a writer commits through (the manifest half of {@link EverStore}). */
export interface ManifestSink {
  readManifest(): Promise<RouteManifest | undefined>;
  writeManifest(manifest: RouteManifest): Promise<void>;
}

/** A reviewed-PR by default vs autonomous direct write — the autonomy decision from the gate. */
export type WriteMode = 'reviewed-pr' | 'autonomous';

/** The outcome of committing a manifest: where it landed + the entry that was written. */
export interface ManifestWriteResult {
  entry: RouteManifestEntry;
  /** 'branch' = direct commit (autonomous); 'pull-request' = opened a PR (reviewed-pr). */
  landed: 'branch' | 'pull-request';
  /** the PR ref/url when `landed === 'pull-request'` (undefined for the in-memory default). */
  pullRequest?: string;
}

/**
 * Commit a new route entry to the manifest in the appropriate mode (FR-010/011). The default writer
 * always writes DIRECTLY through the store (the only thing an in-memory / offline pass can do); the
 * PR-opening writer is the extension that backs `reviewed-pr` mode against a live Git data-plane.
 */
export interface ManifestWriter {
  readonly id: string;
  write(
    next: RouteManifest,
    entry: RouteManifestEntry,
    mode: WriteMode,
    sink: ManifestSink,
  ): Promise<ManifestWriteResult>;
}

/**
 * The deterministic in-memory default: write the new manifest straight to the store and report it
 * landed on the branch. Honors BOTH modes by writing the data either way — the reviewability of a
 * `.ever/` data diff is the review surface when no PR-opening transport is wired (FR-010/014).
 *
 * For a creds-free FILESYSTEM/git-level writer that actually distinguishes the two modes on disk
 * (autonomous ⇒ direct `.ever/routes/manifest.json` write; reviewed-pr ⇒ a staged, un-merged
 * `.ever/proposals/*.json`), use {@link createFsManifestWriter} below.
 *
 * NOTE(M2): the live-Git PR-opening writer (`id: 'git-pull-request'`) is REALIZED below as
 *   {@link createGitPullRequestManifestWriter} — it opens a reviewable PR via the resolved Git
 *   data-plane (`@ever-zero/git-*`) in `reviewed-pr` mode and fast-forwards the branch in `autonomous`
 *   mode (clone → write `.ever/routes/` → commit → push → call the injected `openPullRequest` seam),
 *   proven creds-free in git-pr-writer.test.ts over a real local bare origin. Only binding a LIVE
 *   `@ever-zero/git-*` control-plane `openPullRequest` provider stays deferred — it needs live Git creds,
 *   which this package consumes rather than vendors (CON-001).
 */
export const directManifestWriter: ManifestWriter = {
  id: 'direct',
  async write(next, entry, _mode, sink) {
    await sink.writeManifest(next);
    return { entry, landed: 'branch' };
  },
};

/** Options for the filesystem-backed manifest writer ({@link createFsManifestWriter}). */
export interface FsManifestWriterOptions {
  /** The `.ever/` root the writer lays out under (e.g. the repo's `.ever` dir). REQUIRED. */
  everDir: string;
  /**
   * Where the ACTIVE route manifest lives, relative to `everDir`. Default `routes/manifest.json`
   * (the §14 `.ever/routes/` layout). Written in `autonomous` mode (the "branch" write).
   */
  manifestPath?: string;
  /**
   * Where a `reviewed-pr`-mode manifest is STAGED (an un-merged, reviewable proposal), relative to
   * `everDir`. Default `proposals/` — one JSON per proposed entry, named by its URL slug. The ACTIVE
   * manifest is deliberately NOT advanced in `reviewed-pr` mode (that is the review gate, FR-010/011).
   */
  proposalsDir?: string;
  /** JSON indentation for the written files (default 2; deterministic, diff-friendly). */
  indent?: number;
  /** fs seam override (default real `node:fs/promises`); injectable so a test needs no real disk. */
  fs?: FsLike;
}

/** The minimal filesystem surface the fs writer needs (a creds-free, injectable seam). */
export interface FsLike {
  mkdir(path: string, options: { recursive: true }): Promise<unknown>;
  writeFile(path: string, data: string, encoding: 'utf8'): Promise<void>;
  readFile(path: string, encoding: 'utf8'): Promise<string>;
}

/** The default fs seam: real `node:fs/promises` (no creds; local disk only). */
export const nodeFs: FsLike = {
  mkdir: (path, options) => mkdir(path, options),
  writeFile: (path, data, encoding) => writeFile(path, data, encoding),
  readFile: (path, encoding) => readFile(path, encoding),
};

/** Turn a route URL into a filesystem-safe proposal filename stem (deterministic). */
function proposalStem(url: string): string {
  const cleaned = url.replace(/^\/+/, '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned.length > 0 ? cleaned : 'root';
}

/**
 * Build a REAL, creds-free filesystem-backed manifest writer (`id: 'fs'`). This realizes the
 * PR-vs-direct write-mode decision at the FILESYSTEM/git level WITHOUT any live Git credentials
 * (CON-001): it lays out the §14 `.ever/` data so the diff IS the review surface.
 *
 *   - `autonomous` mode → writes the new manifest straight to `.ever/routes/manifest.json` AND
 *     advances the {@link ManifestSink} (a direct "branch" write; `landed: 'branch'`). A
 *     git-tracked `.ever/` makes this a normal reviewable commit.
 *   - `reviewed-pr` mode → STAGES the proposed manifest as a separate, un-merged file under
 *     `.ever/proposals/<url-slug>.json` and does NOT advance the active manifest or the sink
 *     (`landed: 'pull-request'`, `pullRequest` = the staged path). Promoting the staged file into
 *     `.ever/routes/manifest.json` is the review/merge step — the data diff between the two is the PR.
 *
 * This is the seam the TODO(M2) "git-pull-request" writer slots behind once LIVE Git creds + the
 * `@ever-zero/git-*` data-plane are wired; until then this filesystem layout is the real, creds-free
 * review surface. The fs access is injectable (see {@link FsLike}) so a test needs no real disk.
 *
 * @param options the `.ever/` root + layout paths + an optional fs seam ({@link FsManifestWriterOptions})
 */
export function createFsManifestWriter(options: FsManifestWriterOptions): ManifestWriter {
  const fs = options.fs ?? nodeFs;
  const indent = Number.isFinite(options.indent as number) ? (options.indent as number) : 2;
  const manifestFile = join(options.everDir, options.manifestPath ?? join('routes', 'manifest.json'));
  const proposalsDir = join(options.everDir, options.proposalsDir ?? 'proposals');

  async function writeJson(path: string, value: unknown): Promise<void> {
    await fs.mkdir(dirname(path), { recursive: true });
    await fs.writeFile(path, `${JSON.stringify(value, null, indent)}\n`, 'utf8');
  }

  return {
    id: 'fs',
    async write(next, entry, mode, sink) {
      if (mode === 'autonomous') {
        // Direct write: advance both the on-disk active manifest and the in-process sink.
        await writeJson(manifestFile, next);
        await sink.writeManifest(next);
        return { entry, landed: 'branch' };
      }
      // reviewed-pr: stage the proposed manifest as an un-merged file; do NOT advance the active
      // manifest or the sink (the review gate). The staged path is the PR ref the operator merges.
      const stagedPath = join(proposalsDir, `${proposalStem(entry.url)}.json`);
      await writeJson(stagedPath, next);
      return { entry, landed: 'pull-request', pullRequest: stagedPath };
    },
  };
}

/* ------------------------------------------------- 4c. the live-Git PR writer (B3, was TODO M2) */

/** The control-plane PR-opening seam the live-Git writer calls (prod: a `@ever-zero/git-*` provider). */
export interface OpenManifestPullRequest {
  (input: {
    /** The proposal branch that was pushed. */
    branch: string;
    /** The base branch the PR targets. */
    base: string;
    title: string;
    body: string;
  }): Promise<{ url?: string; id?: string | number } | void>;
}

/** Options for {@link createGitPullRequestManifestWriter}. */
export interface GitPrManifestWriterOptions {
  /** The data repo's clone URL — any git transport (https, ssh, file://, or a local path). */
  readonly repoUrl: string;
  /**
   * Open the PR on the control plane (INJECTED — this package consumes the provider rather than
   * vendoring one, CON-001; prod wires `@ever-zero/git-github`'s `openPullRequest`). Called only in
   * `reviewed-pr` mode, AFTER the proposal branch has been pushed.
   */
  readonly openPullRequest: OpenManifestPullRequest;
  /** The base branch (default `main`). */
  readonly baseBranch?: string;
  /** Where the manifest lives in the repo (default `.ever/routes/manifest.json`). */
  readonly manifestPath?: string;
  /** Proposal-branch name prefix (default `ever/proposal-`). */
  readonly branchPrefix?: string;
  /** Commit identity (defaults: `ever-self-building` / `self-building@ever-zero.local`). */
  readonly authorName?: string;
  readonly authorEmail?: string;
}

/** Run one git command (CLI transport), rejecting on a non-zero exit. */
function runGit(args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('git', args, { cwd, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (c) => (stderr += String(c)));
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`git ${args[0]} failed (${code}): ${stderr.slice(0, 300)}`)),
    );
  });
}

/**
 * The LIVE-GIT pull-request {@link ManifestWriter} (`id: 'git-pull-request'`) — B3, previously the
 * TODO(M2) seam above. It lands the proposed manifest in the data repo itself over REAL git:
 *
 *   - `reviewed-pr` (FR-010/014): clone the repo (base branch) → write the manifest → commit on a
 *     NEW proposal branch → push the branch → call the injected {@link OpenManifestPullRequest}
 *     (the `@ever-zero/git-*` control-plane seam). The active manifest + sink are NOT advanced — the PR
 *     is the review gate; merging it is the promotion.
 *   - `autonomous` (FR-011): clone → write → commit on the BASE branch → push (fast-forward) →
 *     advance the in-process sink. The data repo's history is the audit trail.
 *
 * The git transport is the `git` CLI against ANY url (a loopback/local bare repo proves the full
 * path with no credential — the same transport a hosted origin serves); only the PR-opening call
 * needs a control-plane provider, and that is injected (CON-001). The temp clone is always removed.
 */
export function createGitPullRequestManifestWriter(
  options: GitPrManifestWriterOptions,
): ManifestWriter {
  const base = options.baseBranch ?? 'main';
  const manifestPath = options.manifestPath ?? join('.ever', 'routes', 'manifest.json');
  const prefix = options.branchPrefix ?? 'ever/proposal-';
  const author = options.authorName ?? 'ever-self-building';
  const email = options.authorEmail ?? 'self-building@ever-zero.local';

  return {
    id: 'git-pull-request',
    async write(next, entry, mode, sink) {
      const dir = await mkdtemp(join(tmpdir(), 'ever-manifest-pr-'));
      try {
        await runGit(['clone', '--quiet', '--branch', base, '--depth', '1', options.repoUrl, '.'], dir);
        await runGit(['config', 'user.name', author], dir);
        await runGit(['config', 'user.email', email], dir);

        const branch = mode === 'autonomous' ? base : `${prefix}${proposalStem(entry.url)}`;
        if (mode !== 'autonomous') {
          await runGit(['checkout', '--quiet', '-b', branch], dir);
        }

        const file = join(dir, manifestPath);
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
        await runGit(['add', '-A'], dir);
        await runGit(
          ['commit', '--quiet', '-m', `ever: propose route ${entry.url} (self-building)`],
          dir,
        );
        await runGit(['push', '--quiet', 'origin', branch], dir);

        if (mode === 'autonomous') {
          // Fast-forwarded the base branch — the landed manifest IS the active one now.
          await sink.writeManifest(next);
          return { entry, landed: 'branch' };
        }

        // reviewed-pr: the pushed branch is the proposal; the PR is the review surface. The sink
        // is NOT advanced (the merge is the promotion step).
        const pr = await options.openPullRequest({
          branch,
          base,
          title: `ever: propose route ${entry.url}`,
          body:
            `Self-building proposal for \`${entry.url}\` — the manifest data diff on this branch ` +
            `is the entire change (facts only, Principle 1). Merging promotes the route.`,
        });
        return { entry, landed: 'pull-request', pullRequest: (pr && pr.url) || branch };
      } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => {});
      }
    },
  };
}

/* --------------------------------------------------------------- 5. loop-stage kernel point */

/**
 * The typed shape of a self-improvement LOOP STAGE (013-self-improvement). Genesis + the offline
 * synthesis pass are loop STAGES the kernel schedules, not request-path providers. This package
 * exposes the pass as the `0 synthesize` command today (see index.ts); the kernel now ALSO publishes
 * a typed loop-stage registration point ({@link LoopPoint}) so the stage actually schedules — a
 * `name` + an idempotent `run()` returning the entries it committed this turn.
 *
 * REALIZED (creds-free): the synthesis pass is now a concrete {@link LoopStage} — build it with
 * `synthesisLoopStage(deps)` (pipeline.ts), whose `run()` invokes `pipeline.runSynthesis()` (the
 * SAME offline pass `0 synthesize` runs). The plugin registers it both as the `0 synthesize` command
 * AND on {@link LoopPoint} (as a {@link LoopStageRegistration}) so a kernel/scheduler drives turns
 * directly. `run()` is idempotent: an unchanged spool ⇒ no clusters ⇒ no commits ⇒ `[]`.
 */
export interface LoopStage {
  readonly name: string;
  /** Run one scheduled offline turn; returns the manifest entries committed this turn. */
  run(): Promise<RouteManifestEntry[]>;
}

/**
 * A self-improvement loop stage as ACCUMULATED on the kernel's {@link LoopPoint}. It differs from
 * {@link LoopStage} in exactly one way: its `run(deps)` takes the injected seams at SCHEDULE time
 * rather than at build time — mirroring how a {@link CommandContribution} receives its `run(deps)`.
 *
 * This is what makes the stage REGISTRABLE at plugin-load time, when the `.ever/` store + spool +
 * grounding/eval/preview seams are not yet resolved: the plugin contributes the registration up
 * front, and the scheduler binds the resolved deps when it drives a turn (the same lifecycle the
 * `0 synthesize` command uses). A deps-bound {@link LoopStage} (`synthesisLoopStage(deps)`) is the
 * already-bound form for a host that holds the seams; both delegate to the SAME `runSynthesis` pass.
 */
export interface LoopStageRegistration {
  readonly name: string;
  /**
   * Run one scheduled offline turn against the seams the scheduler injects; returns the manifest
   * entries committed this turn. Idempotent: an unchanged spool commits nothing and returns `[]`.
   */
  run(deps: unknown): Promise<RouteManifestEntry[]>;
}

/**
 * The kernel's typed self-improvement LOOP POINT (013-self-improvement, §8.1). An ACCUMULATING
 * extension point ({@link ExtensionPoint}) the scheduler iterates each turn — every contributed
 * {@link LoopStageRegistration} is kept and driven, exactly like `CommandPoint` for commands. The
 * self-building plugin contributes its synthesis stage here (see `registerSynthesisLoop`, pipeline.ts)
 * so the offline pass ACTUALLY schedules, not merely exists as an exported object.
 *
 * Phantom-typed via `definePoint`, so `reg.get(LoopPoint).add(stage)` is compile-checked and a
 * mistyped point or a string key is a compile error, not a silent runtime miss (cf. @ever-zero/plugin
 * `points.ts`). The id is the conventional dotted namespace the kernel accumulates + diagnoses under.
 */
export const LoopPoint: ExtensionPoint<LoopStageRegistration> = definePoint<LoopStageRegistration>(
  'ever.loop',
);

/* ----------------------------------------------------------------- the bundled seam set */

/**
 * The full set of synthesis swap-points the pipeline reads. All default to the deterministic,
 * vendor-free adapters above; override any subset to swap in a model/live-infra backend (M1/M2).
 *
 * The `similarity` and `nearDuplicate` seams are the two opt-in SEMANTIC upgrades: pass the
 * embedding-cosine backend ({@link createEmbeddingCosineBackend}) and/or the semantic-overlap resolver
 * ({@link createSemanticNearDuplicateResolver}) here and the offline pass selects them — it PRE-EMBEDS
 * them via {@link warmSeam} before its synchronous cluster/propose step (they are {@link Warmable}), so
 * the upgrade is live rather than silently inert. Omit them and the deterministic floor (token-Jaccard,
 * exact-URL — NOT warmable) is the creds-free default, unchanged (CON-001, NFR-006).
 */
export interface SynthesisSeams {
  similarity: SemanticSimilarityBackend;
  nearDuplicate: NearDuplicateResolver;
  indexing: IndexingPromotionPolicy;
  manifestWriter: ManifestWriter;
}

/** The deterministic default seam set (token-Jaccard, exact-URL, noindex-until-threshold, direct). */
export const DEFAULT_SEAMS: SynthesisSeams = {
  similarity: tokenJaccardBackend,
  nearDuplicate: exactUrlResolver,
  indexing: noindexUntilThresholdPolicy,
  manifestWriter: directManifestWriter,
};

/** Merge a partial override over {@link DEFAULT_SEAMS} (swap in only the seams you need). */
export function resolveSeams(overrides?: Partial<SynthesisSeams>): SynthesisSeams {
  return { ...DEFAULT_SEAMS, ...overrides };
}
