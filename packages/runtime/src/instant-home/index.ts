/**
 * Instant home — the single critical-path render + the per-route skeleton (030).
 *
 * Barrel for the instant-home policy: select the home route deterministically from the declared
 * site map, return the live preview URL on home-resolve (never on whole-site), and serve a stable
 * crawlable skeleton for a not-yet-built route. The background-tail orchestration is a sibling
 * module.
 */

export {
  selectHome,
  buildSiteMap,
  isSingleRoute,
  type DeclaredRoute,
  type DeclaredSiteMap,
} from './select-home.js';
export { renderSkeleton, type RenderedResponse } from './skeleton.js';
export { runInstantHomeTurn, type InstantHomeResult } from './critical-path.js';
