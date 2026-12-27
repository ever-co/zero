/**
 * @ever-zero/plugin-self-building — commit: an admitted proposal → a reviewable route-manifest diff.
 *
 * An ADMITTED gate result lands as a reviewable DATA diff to the route manifest in `.ever/`
 * (FR-010): reviewed-PR by default, autonomous only where evals are trusted (FR-011); versioned and
 * REVERSIBLE — a bad batch is a revert, not a forensic exercise (FR-014). The committed entry
 * carries exactly {url, intent, groundingQuery, layout} + provenance (origin: 'synthesis') and
 * ASSERTS NO FACTS (Principle 1, Principle 5). Committing rejected results is refused.
 */

import type {
  EverStore,
  GateResult,
  RouteManifest,
  RouteManifestEntry,
} from '../contracts.js';
import {
  directManifestWriter,
  noindexUntilThresholdPolicy,
  type IndexingPromotionPolicy,
  type ManifestWriter,
} from '../seams.js';

export interface CommitOptions {
  /** Version stamp for the new manifest (defaults to wall-clock ISO-8601). */
  version?: string;
  now?: () => Date;
  /**
   * The indexing-promotion seam (028 swap-point): the `indexing` state a synthesized route is born
   * with. Default: {@link noindexUntilThresholdPolicy} (born `noindex`). The engagement-driven
   * promoter (`createEngagementThresholdPolicy`) is realized + creds-free and slots in here behind
   * the same interface; the live-Git-creds variant of the durable store stays the M2 seam (seams.ts).
   */
  indexing?: IndexingPromotionPolicy;
  /**
   * The manifest-writer seam (028 swap-point): how the diff lands. Default: {@link directManifestWriter}
   * (in-memory direct write — the reviewable `.ever/` data diff IS the review surface). The creds-free
   * filesystem/git-level writer (`createFsManifestWriter`) slots in here and honors `reviewed-pr` vs
   * `autonomous` on disk; the live-Git-creds PR-opening writer stays the M2 seam (see seams.ts).
   */
  writer?: ManifestWriter;
}

/** Build the route-manifest entry for an admitted proposal (DATA, asserts no facts). */
export function entryFromGate(
  result: GateResult,
  indexing: IndexingPromotionPolicy = noindexUntilThresholdPolicy,
): RouteManifestEntry {
  return {
    url: result.proposal.url,
    intent: result.proposal.intent,
    groundingQuery: result.proposal.groundingQuery,
    layout: result.proposal.layout,
    origin: 'synthesis',
    status: 'active',
    // The noindex-until-threshold decision now lives behind the IndexingPromotionPolicy seam (028
    // swap-point). The default is the conservative reading — a freshly synthesized route is born
    // `noindex`; the engagement-driven promotion step that flips it (promoteManifestIndexing /
    // engagementThresholdPolicy, seams.ts) is REALIZED + creds-free.
    indexing: indexing.indexingForNew(),
  };
}

/**
 * Commit an admitted gate result to the `.ever/` route manifest. Reads the current manifest,
 * appends the synthesized entry as a reviewable diff, writes the new versioned manifest via the
 * {@link ManifestWriter} seam, and returns the committed entry. REFUSES to commit a rejected result
 * (the guardrail at the seam).
 *
 * The reviewed-PR-vs-direct decision (028 swap-point) is delegated to the writer seam: the default
 * {@link directManifestWriter} writes the data diff directly (reviewable as a `.ever/` diff); the
 * PR-opening writer (TODO(M2), seams.ts) backs `reviewed-pr` mode against a live Git data-plane. The
 * gate's `reviewMode` selects the mode; both honor the same {@link EverStore} surface.
 *
 * Reconciliation is non-destructive to RETIRED history: an existing ACTIVE entry at the same URL is
 * replaced (the URL is re-grown), but a retired entry at a DIFFERENT url is preserved — a retire is a
 * reversible status flip, never a delete (FR-014). The committed entry always lands LAST so the diff
 * reads as "added at the end".
 *
 * @param result  the admitted gate result to commit (a rejected result is refused)
 * @param store   the `.ever/` store to read/write the manifest through
 * @param options version/clock, the indexing-promotion seam, and the manifest-writer seam
 */
export async function commitGate(
  result: GateResult,
  store: EverStore,
  options: CommitOptions = {},
): Promise<RouteManifestEntry> {
  if (result.decision !== 'admit') {
    throw new Error(
      `@ever-zero/plugin-self-building: refusing to commit a rejected proposal for ${result.proposal.url} ` +
        `— a reject degrades to a content gap, never a committed route (FR-017).`,
    );
  }

  const now = options.now ?? (() => new Date());
  const writer = options.writer ?? directManifestWriter;
  const indexing = options.indexing ?? noindexUntilThresholdPolicy;
  const current: RouteManifest = (await store.readManifest()) ?? { version: '', routes: [] };
  const entry = entryFromGate(result, indexing);

  // Reconcile: replace an existing entry at the same URL, else append (grow the missing set).
  const routes = (current.routes ?? []).filter((r) => r.url !== entry.url);
  routes.push(entry);

  const next: RouteManifest = {
    version: options.version ?? now().toISOString(),
    routes,
  };
  const writeResult = await writer.write(next, entry, result.reviewMode, store);
  return writeResult.entry;
}
