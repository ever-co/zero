/**
 * Contract: the /jobs + /jobs/:id route, projection, and invalidation-tag behavior.
 *
 * Feature 033-jobs-site-example. The authoritative shape of how the example's jobs routes are served
 * and invalidated. This is a COMPOSITION contract: the routes flow through the STANDARD pipeline
 * (resolve → ground → cache probe → Tier-2 fill → project → cache, §24.5) owned by
 * 003-runtime-lifecycle; the example introduces no bespoke handler (CON-001). What this file pins is
 * the jobs-specific request/projection/invalidation surface the example asserts against
 * (spec FR-009, FR-010, FR-016, FR-017, FR-019).
 *
 * Source: design doc §24.5 (the /jobs walkthrough), §10 / Listing 3 (cache key + tag invalidation),
 * §8.1 (data push → recompute dataVersion), §56 / §10 "Shared vs. per-user" (canonical vs personalized).
 */

// The grounded record shape the plan projects is the confidence-gated record from the sibling contract
// (one schema across extraction, plan, and render). The harness mirrors these shapes in
// `examples/jobs-site.test/src/contracts.ts` (the local, in-lock-step copy it imports).
import type { JobRecord } from './extraction-record';

// ---------------------------------------------------------------------------
// Resolve — one URL, many audiences (§24.5, Constitution Principle 7)
// ---------------------------------------------------------------------------

export type Audience = 'human-html' | 'agent-md' | 'agent-json' | 'mcp' | 'crawler';

export interface ResolvedRequest {
  route: '/jobs' | '/jobs/:id';
  intent: 'list-jobs' | 'show-job';
  audience: Audience;
  /** coarse, privacy-preserving bucket; "anon" for crawlers/anonymous; NEVER raw PII (§10, §56). */
  visitorClass: string;
}

// ---------------------------------------------------------------------------
// The cache key (Listing 3) — owned by 003-runtime-lifecycle; shown for the invalidation contract.
// ---------------------------------------------------------------------------

export interface CacheKey {
  route: string;
  intent: string;
  audience: Audience;
  visitorClass: string;
  dataVersion: string; // content hash of the jobs/ grounding data
  modelVersion: string;
  kitVersion: string;
}

// ---------------------------------------------------------------------------
// Projection — one plan → every surface (§24.5, FR-017)
// ---------------------------------------------------------------------------

/** The one plan the JobsBoard/card Tier-2 fill produces; projected per audience (deterministic). */
export interface JobsPlan {
  /**
   * Stable, deterministic plan id derived from (route, sorted record ids) — the SAME across every
   * audience projection of one request, so bi-modal projections share a planId (FR-017; asserted by
   * quickstart §6 / the e2e fixture). Same input → same id (Principle 3).
   */
  planId: string;
  route: '/jobs' | '/jobs/:id';
  /** grounded job records (provenance carried); the plan is valid-by-construction (Principle 3). */
  grounded: true;
  /** the grounded records this plan projects (the Tier-2 fill target). */
  records: JobRecord[];
}

export interface Projection {
  audience: Audience;
  body: string; // HTML | Markdown | JSON | MCP resource — all from the SAME JobsPlan
  /** crawler/anon HTML carries JobPosting structured data and is the canonical shared render. */
  structuredData?: 'JobPosting';
}

// ---------------------------------------------------------------------------
// Invalidation — a jobs/ push recomputes dataVersion → tag-drops ONLY /jobs + /jobs/:id (§10, §8.1)
// ---------------------------------------------------------------------------

export type DataPushScope =
  | { kind: 'jobs-content'; changedRecordIds: string[] } // add/edit/remove a job file
  | { kind: 'ever-artifact' }; // a .ever/ write-back (demand rollup, distilled template)

export interface InvalidationResult {
  /** true only for a jobs-content push; a .ever/ write-back does NOT recompute jobs/ dataVersion. */
  recomputedJobsDataVersion: boolean;
  /** the tag dropped — scoped to jobs; never a global flush for a data push (§10). */
  tag: 'jobs' | null;
  /** exactly the keys invalidated: /jobs plus the affected /jobs/:id — nothing else (FR-009). */
  invalidatedRoutes: ('/jobs' | '/jobs/:id')[];
  /** no rebuild, no redeploy — affected routes re-render on demand or re-bake if Tier-0 (FR-010). */
  rebuildRequired: false;
}

/**
 * The invalidation contract the example asserts:
 *  - a 'jobs-content' push recomputes the jobs/ dataVersion and tag-invalidates ONLY /jobs and the
 *    affected /jobs/:id keys; unaffected routes are untouched; no rebuild/redeploy.
 *  - a 'ever-artifact' push (self-improvement write-back) recomputes NOTHING for jobs/ content and
 *    invalidates NO content route (FR-015) — otherwise the prebake loop would invalidate the very
 *    content it just optimized.
 */
export declare function invalidateOnPush(scope: DataPushScope): InvalidationResult;

// ---------------------------------------------------------------------------
// Canonical vs personalized (§10 "Shared vs. per-user", §56, FR-019) — keep the site indexable.
// ---------------------------------------------------------------------------

export interface RenderPolicy {
  /** crawler + anonymous → the canonical, shared-cache render; maximizes hit-rate and SEO stability. */
  canonicalShared(req: ResolvedRequest): boolean;
  /**
   * A personalized (visitor-class) render is cached in a per-(route, visitorClass) namespace and
   * MUST NOT displace the canonical shared render or leak identity into a shared cache key (Appendix F).
   */
  personalizedNamespace(req: ResolvedRequest): string | null;
}

/**
 * The route serving contract — the example asserts that /jobs and /jobs/:id:
 *  - flow through the standard pipeline (no bespoke handler, CON-001, §24.5);
 *  - project bi-modally from one JobsPlan (FR-017);
 *  - serve the canonical shared render to crawlers/anon, never displaced by personalization (FR-019);
 *  - are stable, crawlable, indexable URLs with JobPosting structured data (Constitution Principle 11).
 */
export interface JobsRouteContract {
  resolve(url: string, audience: Audience, visitorClass: string): ResolvedRequest;
  project(plan: JobsPlan, audience: Audience): Projection;
  invalidateOnPush(scope: DataPushScope): InvalidationResult;
  renderPolicy: RenderPolicy;
}
