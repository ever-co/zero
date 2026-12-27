/**
 * The REAL RenderPipeline over `Runtime.handle` (030, §41/§60, FR-009/010/012, NFR-001/002).
 *
 * The background tail builds each route through a {@link RenderPipeline}. Before this module the ONLY
 * implementations were FAKES in test files — no production code mapped a real render, so the tail's
 * "same machinery as a foreground request" claim (FR-010) was type-level only. This is the ONE place
 * that claim becomes true: `createRuntimePipeline(handle, versions)` returns a `RenderPipeline` whose
 * `render({ route, intent, key })` issues a SYNTHETIC request to the runtime's own `handle` (behind
 * the prebake origin + user-agent, so a tail build's served demand signal is attributed to the
 * prebaker, not a real visitor), drains the body, and maps the response to a {@link BuildOutcome}:
 *
 *   - a 200 (any cache tier) ⇒ `{ state: 'live', tier }` — built through the real tiers (FR-010); the
 *     §10 cache fill means the SAME route is an L1 hit on a subsequent live request (built once, FR-014);
 *   - a Tier-3 heal-budget exhaustion (`x-ever-heal: fallback`) ⇒ `{ state: 'fell-back', via:
 *     'tier2-template', reason: 'budget' }` — a SAFE Tier-2 template was served, never broken code (FR-011);
 *   - any other failure (a typed error response / non-200) ⇒ `{ state: 'fell-back', via: 'skeleton',
 *     reason: 'ungrounded' }` — the tail records the fallback and moves on, never poisoning the rest (FR-011).
 *
 * Because every build goes THROUGH `handle`, determinism, grounding, and the §58 policy gate are
 * preserved off the critical path for free (FR-012, Principles 3/5/6) — the background relaxes nothing.
 * No second renderer exists (FR-009). The runtime never names a vendor: it passes its own bound
 * `handle` closure (Constitution P8).
 *
 * Grounding: §41/§60, FR-009/010/011/012/014, NFR-001/002, Constitution P3/P8. Nothing invented.
 */

import { RenderTier } from "../types.js";
import type { BuildKey, BuildOutcome, RenderPipeline } from "./contracts.js";

/** The synthetic origin a tail build renders behind (never a real host — mirrors the prebaker). */
export const TAIL_ORIGIN = "https://prebake.local";

/** The user-agent a tail build marks its synthetic request with (the prebaker's, for attribution). */
export const TAIL_USER_AGENT = "ever-prebaker";

/** Versions stamped on the synthetic request's cache key context (kept for parity with foreground). */
export interface RuntimePipelineVersions {
  kitVersion: string;
  dataVersion: string;
}

/** Options for {@link createRuntimePipeline} (all optional; defaults mirror the prebaker). */
export interface RuntimePipelineOptions {
  /** The synthetic origin (default {@link TAIL_ORIGIN}). */
  origin?: string;
  /** The synthetic user-agent (default {@link TAIL_USER_AGENT}). */
  userAgent?: string;
}

/** A parsed view of the headers a {@link createRuntimePipeline} render reads. Exported for tests. */
export interface RenderResponseSignals {
  status: number;
  cache: string | null;
  tier: number | null;
  heal: string | null;
  error: string | null;
}

/** Read the load-bearing headers off a served Response into a small struct (one place to map them). */
export function readResponseSignals(res: Response): RenderResponseSignals {
  return {
    status: res.status,
    cache: res.headers.get("x-ever-cache"),
    tier: parseTier(res.headers.get("x-ever-tier")),
    heal: res.headers.get("x-ever-heal"),
    error: res.headers.get("x-ever-error"),
  };
}

/** Parse the `x-ever-tier` header to a RenderTier number, or null if absent/unparseable. */
function parseTier(raw: string | null): number | null {
  if (raw == null) return null;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : null;
}

/**
 * Map a served response's signals to a {@link BuildOutcome}. PURE + exported so the mapping is unit-
 * testable without a runtime. The precedence is: a typed error / non-200 is a fallback FIRST (a build
 * that errored is never reported `live`); then a Tier-3 heal-budget exhaustion is a `tier2-template`
 * fallback; otherwise the build is `live` at the served tier.
 */
export function outcomeFromSignals(signals: RenderResponseSignals): BuildOutcome {
  // A typed error response (non-200 / x-ever-error) — the build could not be made safe (FR-011).
  if (signals.status !== 200 || signals.error) {
    return { state: "fell-back", via: "skeleton", reason: "ungrounded" };
  }
  // A Tier-3 heal loop that EXHAUSTED its budget served a safe Tier-2 template (never broken code, FR-011).
  if (signals.heal === "fallback") {
    return { state: "fell-back", via: "tier2-template", reason: "budget" };
  }
  // Built through the real tiers (FR-010). The served tier (0-3) is the build's tier; default Tier-3.
  const tier = isRenderTier(signals.tier) ? signals.tier : RenderTier.Synthesis;
  return { state: "live", tier };
}

/** Narrow a number to the RenderTier union (0|1|2|3). */
function isRenderTier(n: number | null): n is 0 | 1 | 2 | 3 {
  return n === 0 || n === 1 || n === 2 || n === 3;
}

/**
 * Build a {@link RenderPipeline} backed by the runtime's own `handle`. Each `render` issues a synthetic
 * GET to `handle` (behind the prebake origin + UA so the tail's served signal is attributed to the
 * prebaker), drains the body so the §10 cache fill completes BEFORE the outcome is reported (otherwise
 * the build could "finish" before the route is cached), and maps the response to a {@link BuildOutcome}.
 * This is the same-machinery bridge (FR-009/010): the tail renders through the EXACT request pipeline a
 * foreground request uses — no second renderer, determinism/grounding/policy-gate preserved (FR-012).
 *
 * @param handle the runtime's bound request handler (`Runtime.handle`)
 * @param _versions kit/data versions (carried for parity; the key already encodes them)
 * @param options synthetic origin / user-agent overrides (default: the prebaker's)
 */
export function createRuntimePipeline(
  handle: (req: Request) => Promise<Response>,
  _versions: RuntimePipelineVersions,
  options: RuntimePipelineOptions = {},
): RenderPipeline {
  const origin = options.origin ?? TAIL_ORIGIN;
  const userAgent = options.userAgent ?? TAIL_USER_AGENT;

  return {
    async render(args: { route: string; intent: string; key: BuildKey }): Promise<BuildOutcome> {
      const url = `${origin}${args.route}`;
      let res: Response;
      try {
        res = await handle(new Request(url, { headers: { "user-agent": userAgent } }));
      } catch {
        // handle() itself threw (an unexpected internal fault) — the tail records a fallback and moves
        // on, never poisoning the rest of the tail (FR-011). The route stays serveable as a skeleton.
        return { state: "fell-back", via: "skeleton", reason: "ungrounded" };
      }
      const signals = readResponseSignals(res);
      // Drain the body so the persist stage's cache-fill completes before we report the outcome — a
      // built route MUST be an L1 hit on the next live request (built exactly once, FR-010/014).
      await res.text().catch(() => {});
      return outcomeFromSignals(signals);
    },
  };
}
