/**
 * Bootstrap-vs-steady-state signal selection + hand-off (030, §8.1, FR-008/FR-009).
 *
 * "eager-on-bootstrap, traffic-driven thereafter" (§8.1): a brand-new site (no traffic) ranks the
 * tail by the DECLARED SITE MAP (eager, one-time); a site with accrued traffic ranks it by the
 * §8.1 TRAFFIC CURVE on subsequent deploys. The SAME prebake engine consumes whichever applies —
 * there is no second build path (FR-009, "the same machinery"). The background tail-build (§41/§60)
 * IS the §8.1 prebake/promotion loop, just kicked with a different signal.
 *
 * Grounding: §8.1 ("the same machinery"; eager-on-bootstrap → traffic-driven), FR-007/008/009.
 */

import type { DeclaredSiteMap } from '../instant-home/select-home.js';
import { bootstrapSignal } from './site-map.js';
import type { PrebakeSignal, TrafficRollupRef } from './contracts.js';

/** Whether a site has accrued traffic — drives bootstrap vs steady-state (§8.1). */
export interface SignalContext {
  /** the committed §8.1 traffic rollup, if any has accrued (the steady-state signal). */
  trafficRollup?: TrafficRollupRef;
  /** the declared site map (always available — the bootstrap signal). */
  siteMap: DeclaredSiteMap;
}

/**
 * Select the prebake signal: the traffic curve when a rollup has accrued (steady state, FR-008),
 * else the declared site map (bootstrap, eager + one-time, FR-007). The chosen signal feeds the ONE
 * prebake engine — this function never introduces a second build path (FR-009).
 */
export function selectPrebakeSignal(ctx: SignalContext): PrebakeSignal {
  if (ctx.trafficRollup) {
    return { kind: 'traffic-curve', rollup: ctx.trafficRollup }; // steady state (FR-008)
  }
  return bootstrapSignal(ctx.siteMap); // bootstrap (FR-007)
}

/** Whether this is the bootstrap (no-traffic) turn — the eager, one-time declared-site-map pass. */
export function isBootstrap(signal: PrebakeSignal): boolean {
  return signal.kind === 'declared-site-map';
}
