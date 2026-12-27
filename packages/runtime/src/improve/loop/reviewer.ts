/**
 * @ever-zero/runtime · improve/loop — Reviewer.review(): observed signals → delivery-only proposals.
 *
 * The offline review/propose pass (FR-015/016/017/018, §52). It compares the observed {@link
 * LoopSignals} to the delivery goal + current best practice and emits a set of {@link
 * ImprovementProposal}s whose write-set is ⊆ {@link DeliveryWriteTarget} — cheaper/faster/safer
 * DELIVERY tuning, NEVER "what the site says" (delivery-not-truth, §52 Table 26).
 *
 * TWO load-bearing invariants, enforced BY CONSTRUCTION here:
 *   - PROPOSE, NEVER PUSH (FR-016): `review()` writes NOTHING. Its only output is reviewable proposals
 *     (each a PR ref + an eval justification + an immutable preview). There is NO production-mutation
 *     path on this object.
 *   - DELIVERY, NOT TRUTH (FR-017/018, D10): every proposal is run through {@link assertDeliveryOnly}
 *     before it is returned. A proposal whose write-set escapes {@link DELIVERY_WRITE_TARGETS} (a
 *     content-touching diff) is REJECTED PRE-PR — it is dropped from the result and recorded as a
 *     rejection, never surfaced as a PR. This proves the write-set guard NON-VACUOUSLY: a synthetic
 *     content-touching write does not slip through.
 *
 * CREDS-FREE DETERMINISTIC FLOOR: the proposal SET (which routes, which action, which write target)
 * is derived from the signals with no model — a hot route with a low eval distills a tighter
 * instruction, a hot erroring route blocks its autonomy, a healthy hot route promotes its cache tier.
 * The human-readable rationale NOTE is an injected {@link RationaleSource} seam: the default is a
 * deterministic template (creds-free); a live model leg (AI-Gateway/OpenAI) supplies a richer note
 * behind the same seam, gated by the caller (it never changes the write-set, only the prose).
 */

import {
  DELIVERY_WRITE_TARGETS,
  type DeliveryWriteTarget,
  type EvalScore,
  type ImprovementAction,
  type ImprovementProposal,
  type LoopSignals,
  type PreviewEnvironment,
  type Reviewer,
} from './contracts.js';

/** The traffic share at/above which a route counts as "hot" (worth a delivery proposal). */
export const DEFAULT_HOT_SHARE = 0.05;
/** The eval score below which a hot route warrants a DISTILL (a tighter instruction). */
export const DEFAULT_FAITHFULNESS_FLOOR = 0.8;

/**
 * A REJECTION recorded when a proposed write-set escaped the delivery surface (FR-017). The proposal
 * is dropped from the PR set; the rejection is reported so the guard is observable (never silent).
 */
export interface RejectedProposal {
  route: string;
  action: ImprovementAction;
  /** the offending write-set (NOT a subset of {@link DELIVERY_WRITE_TARGETS}). */
  writes: string[];
  reason: 'content-touching-write-rejected-pre-pr';
}

/** The result of a review pass: the delivery-only PR set + any pre-PR rejections + the read signals. */
export interface ReviewResult {
  /** the REAL delivery-only proposals (each reviewable; the loop never auto-pushes, FR-016). */
  proposals: ImprovementProposal[];
  /** proposals whose write-set escaped the delivery surface — rejected PRE-PR (FR-017, the guard bites). */
  rejected: RejectedProposal[];
  /** INVARIANT: review writes NOTHING — it proposes, never pushes. */
  mutated: false;
}

/**
 * Supplies the human-readable rationale note for one proposal. The DEFAULT is a deterministic,
 * creds-free template; a live model leg implements the same seam to enrich the prose (gated by the
 * caller). It NEVER influences the write-set — only the `note` string (delivery-not-truth holds).
 */
export interface RationaleSource {
  rationale(input: {
    route: string;
    action: ImprovementAction;
    before: number;
    errors: number;
  }): Promise<string> | string;
}

/** The creds-free default rationale: a deterministic one-line template (no model, golden-friendly). */
export const DEFAULT_RATIONALE: RationaleSource = {
  rationale({ route, action, before, errors }) {
    const why =
      action === 'block'
        ? `errors observed (${errors}) — hold autonomy`
        : action === 'distill'
          ? `eval ${before.toFixed(2)} below floor — distill a tighter delivery instruction`
          : `healthy hot route (eval ${before.toFixed(2)}) — promote a cheaper cache tier`;
    return `${action} ${route}: ${why}. Delivery-only (cheaper/faster/safer); never changes what the site says.`;
  },
};

/**
 * Assert a proposed write-set is ⊆ {@link DELIVERY_WRITE_TARGETS} (the delivery surface, FR-017). A
 * write that escapes it (e.g. `content/…`, `.ever/journal/…`) is a CONTENT-TOUCHING diff the loop may
 * NEVER make — this returns the offending entries so the caller rejects the proposal PRE-PR.
 *
 * @returns the subset of `writes` that are NOT valid delivery targets ([] ⇒ the write-set is clean).
 */
export function assertDeliveryOnly(writes: readonly string[]): string[] {
  return writes.filter((w) => !DELIVERY_WRITE_TARGETS.has(w as DeliveryWriteTarget));
}

/** Decide the delivery action + write-set for a route's signals (cheaper/faster/safer, never truth). */
function actionFor(
  evalScore: number | undefined,
  errors: number,
): { action: ImprovementAction; writes: DeliveryWriteTarget[] } {
  // A hot route that ERRORS → BLOCK its autonomy (a safety delivery change in ever.yml#improve).
  if (errors > 0) return { action: 'block', writes: ['ever.yml#improve'] };
  // A low eval on a hot route → DISTILL a tighter instruction (delivery-only guidance edit).
  if (evalScore !== undefined && evalScore < DEFAULT_FAITHFULNESS_FLOOR) {
    return { action: 'distill', writes: ['.ever/instructions.md'] };
  }
  // A healthy hot route → PROMOTE its cache tier (cheaper/faster, delivery config only).
  return { action: 'promote', writes: ['ever.yml#cache'] };
}

/** Slugify a route for a PR ref + a preview URL path ("/pricing" → "pricing", "/" → "home"). */
function slugRoute(route: string): string {
  return route.replace(/^\/+|\/+$/g, '').replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'home';
}

/** Build the immutable preview env for a proposal (a LINK, never an iframe — FR-020/NFR-006). */
function previewFor(action: ImprovementAction, route: string, note: string): PreviewEnvironment {
  const slug = slugRoute(route);
  return {
    url: `ever-preview://improve/${action}-${slug}`,
    immutable: true,
    review: { humanHtml: `<section>${note}</section>`, agentDiff: `# ${action} ${route}\n${note}\n` },
  };
}

export interface DeliveryReviewerDeps {
  /** the human-readable rationale seam (default {@link DEFAULT_RATIONALE} — creds-free). */
  rationale?: RationaleSource;
  /** the traffic share at/above which a route is "hot" (default {@link DEFAULT_HOT_SHARE}). */
  hotShare?: number;
}

/**
 * The delivery-only Reviewer (FR-015/016/017/018). For each HOT route (traffic share ≥ the hot bar)
 * it derives a delivery action + write-set from the route's eval + error signal, attaches an eval
 * justification + an immutable preview, runs the write-set GUARD, and returns only the clean,
 * delivery-only proposals. It writes NOTHING (propose, never push).
 */
export class DeliveryReviewer implements Reviewer {
  private readonly rationale: RationaleSource;
  private readonly hotShare: number;
  constructor(deps: DeliveryReviewerDeps = {}) {
    this.rationale = deps.rationale ?? DEFAULT_RATIONALE;
    this.hotShare = deps.hotShare ?? DEFAULT_HOT_SHARE;
  }

  /** The contract surface: emit the delivery-only proposal set (rejections are dropped, FR-017). */
  async review(signals: LoopSignals): Promise<ImprovementProposal[]> {
    return (await this.reviewDetailed(signals)).proposals;
  }

  /**
   * The richer pass that ALSO surfaces the pre-PR rejections (so a test can prove the write-set guard
   * bit non-vacuously). `0 review` consumes {@link review}; the detailed form is for diagnostics.
   */
  async reviewDetailed(signals: LoopSignals): Promise<ReviewResult> {
    const evalByRoute = new Map<string, number>();
    for (const s of signals.evals.scores) {
      // An eval scenario is keyed by its scenario name; when it names a route ("/pricing …") we map
      // the leading path token to the route so a route's eval can be looked up. A bare scenario that
      // IS a route string maps directly.
      const route = routeOf(s.scenario);
      if (route !== null && !evalByRoute.has(route)) evalByRoute.set(route, s.score);
    }
    const errorsByRoute = new Map<string, number>();
    for (const t of signals.traces) {
      const route = routeOf(t.resolvedIntent);
      if (route !== null) errorsByRoute.set(route, (errorsByRoute.get(route) ?? 0) + (t.errors ?? 0));
    }

    // The hot routes, most-trafficked first (a stable, diffable proposal order).
    const hot = [...signals.traffic.routes]
      .filter((r) => r.share >= this.hotShare)
      .sort((a, b) => b.share - a.share);

    const proposals: ImprovementProposal[] = [];
    const rejected: RejectedProposal[] = [];

    for (const { route } of hot) {
      const before = evalByRoute.get(route);
      const errors = errorsByRoute.get(route) ?? 0;
      const { action, writes } = actionFor(before, errors);

      // THE GUARD (FR-017): a write-set that escapes the delivery surface is rejected PRE-PR. The
      // deterministic floor's {@link actionFor} ONLY ever returns hardcoded delivery targets
      // (`ever.yml#improve` / `.ever/instructions.md` / `ever.yml#cache`), so `assertDeliveryOnly`
      // here is ALWAYS `[]` and this escape arm is structurally unreachable through the floor. The
      // SAME guard logic on the model-backed seam — {@link DeliveryReviewer.guard} — IS reachable and
      // is tested NON-VACUOUSLY (improve-loop.test.ts: a `content/…` write is rejected pre-PR, a pure
      // delivery write-set passes). So this is a defensive-invariant twin, not a coverable line.
      const escaped = assertDeliveryOnly(writes);
      /* v8 ignore next 4 -- defensive invariant: actionFor never emits a content-touching write; the live equivalent (DeliveryReviewer.guard) is tested in improve-loop.test.ts */
      if (escaped.length > 0) {
        rejected.push({ route, action, writes: [...writes], reason: 'content-touching-write-rejected-pre-pr' });
        continue;
      }

      const beforeScore: EvalScore = { scenario: `${route} (observed)`, score: before ?? 1 };
      // distill/promote nudge the bar toward 1; block holds it (a safety change, not a quality gain).
      const afterScore: EvalScore = {
        scenario: `${route} (proposed)`,
        score: action === 'block' ? beforeScore.score : Math.min(1, beforeScore.score + (1 - beforeScore.score) * 0.5),
      };
      const note = String(await this.rationale.rationale({ route, action, before: before ?? 1, errors }));

      proposals.push({
        prRef: `review/${action}-${slugRoute(route)}`,
        action,
        route,
        writes,
        justification: { before: [beforeScore], after: [afterScore], note },
        preview: previewFor(action, route, note),
        status: 'proposed',
      });
    }

    return { proposals, rejected, mutated: false };
  }

  /**
   * Lower an ARBITRARY proposed write-set (e.g. one a model-backed reviewer suggested) to a guarded
   * proposal: if any write escapes the delivery surface the whole proposal is rejected pre-PR and
   * `null` is returned; otherwise a well-formed delivery-only proposal is built. This is the single
   * choke point the write-set guard defends — the floor and any external proposer both pass through it.
   */
  guard(input: {
    route: string;
    action: ImprovementAction;
    writes: string[];
    note?: string;
    before?: number;
  }): { proposal: ImprovementProposal } | { rejected: RejectedProposal } {
    const escaped = assertDeliveryOnly(input.writes);
    if (escaped.length > 0) {
      return {
        rejected: {
          route: input.route,
          action: input.action,
          writes: [...input.writes],
          reason: 'content-touching-write-rejected-pre-pr',
        },
      };
    }
    const before = input.before ?? 1;
    const beforeScore: EvalScore = { scenario: `${input.route} (observed)`, score: before };
    const afterScore: EvalScore = {
      scenario: `${input.route} (proposed)`,
      score: input.action === 'block' ? before : Math.min(1, before + (1 - before) * 0.5),
    };
    const note = input.note ?? `${input.action} ${input.route}: delivery-only change.`;
    return {
      proposal: {
        prRef: `review/${input.action}-${slugRoute(input.route)}`,
        action: input.action,
        route: input.route,
        writes: input.writes as DeliveryWriteTarget[],
        justification: { before: [beforeScore], after: [afterScore], note },
        preview: previewFor(input.action, input.route, note),
        status: 'proposed',
      },
    };
  }
}

/**
 * Extract a leading route path from a scenario/intent string. A string that starts with "/" yields
 * its leading path token ("/pricing — tighten" → "/pricing"); a bare "/" yields "/"; anything else
 * yields null (it does not name a route).
 */
function routeOf(s: string): string | null {
  const trimmed = s.trim();
  if (!trimmed.startsWith('/')) return null;
  const token = trimmed.split(/\s+/)[0]!;
  return token === '/' ? '/' : token.replace(/\/+$/, '') || '/';
}
