/**
 * The instant-home critical-path policy — return the preview URL on home, never on whole-site
 * (030, §41 / §65.1 / §60, FR-001/FR-002/NFR-007).
 *
 * HOME is the single render the user waits on: the live preview URL returns the moment home
 * resolves; the response NEVER blocks on the tail (§41 "the user never waits for the whole site").
 * The rest of the declared site map is ENQUEUED to the background build (not awaited, FR-002). Home
 * is still subject to the per-request budget (§25) and streams (delta → preview → final, §60) —
 * instant-home is "one page on the critical path", not "zero latency" (NFR-007).
 *
 * Grounding: §41 (instant home + KEY FEATURE), §65.1, §60, FR-001/002, NFR-007.
 */

import {
  enqueueTail,
  type BackgroundTail,
  type RollupResolver,
  type TailVersions,
} from '../background-tail/orchestrator.js';
import { isSingleRoute } from './select-home.js';
import type {
  BackgroundBuild,
  PrebakeSignal,
  RenderPipeline,
  SingleFlightRegistry,
} from '../background-tail/contracts.js';
import type { DeclaredRoute, DeclaredSiteMap } from './select-home.js';
import type { RouteManifest } from '../types.js';

/** The home critical-path result: the live preview URL + the (already-enqueued, not-awaited) tail. */
export interface InstantHomeResult {
  /** the live preview URL — produced on HOME-resolve, never on whole-site completion (FR-001). */
  previewUrl: string;
  /** the tail, already enqueued to the BackgroundBuild seam — NOT awaited on this path (FR-002). */
  tail: BackgroundTail;
}

/**
 * Resolve HOME (the single critical-path render) and return its live preview URL, while ENQUEUING
 * the rest of the declared site map to the background build — the response does not await the tail
 * (FR-001, FR-002, NFR-007). A single-route site has an EMPTY tail (no durable job needed).
 *
 * `resolveHome` synthesizes the home render and yields the preview URL; the runtime owns the actual
 * render (this policy only enforces the critical-path boundary). The tail enqueue happens AFTER the
 * preview URL is captured so the URL is never gated on the tail.
 */
export async function runInstantHomeTurn(args: {
  siteMap: DeclaredSiteMap;
  signal: PrebakeSignal;
  bg: BackgroundBuild;
  pipeline: RenderPipeline;
  singleFlight: SingleFlightRegistry;
  versions: TailVersions;
  /** resolve HOME to its live preview URL (the one render the user waits on, FR-001). */
  resolveHome: (home: DeclaredRoute) => Promise<{ previewUrl: string }>;
  /** optional cache-warm fn for the nav targets (short work, FR-004). */
  warm?: (route: DeclaredRoute) => Promise<void>;
  /** optional route manifest — required (with `resolveArtifact`) to rank the tail by the 012 curve (FR-008). */
  manifest?: RouteManifest;
  /** optional rollup resolver — resolves a `traffic-curve` signal's ref to the committed artifact (FR-008). */
  resolveArtifact?: RollupResolver;
}): Promise<InstantHomeResult> {
  // (1) HOME is the single render the user waits on — produce the preview URL on home-resolve.
  const { previewUrl } = await args.resolveHome(args.siteMap.home);

  // (2) A single-route site has no tail — return immediately (spec edge case).
  if (isSingleRoute(args.siteMap)) {
    return { previewUrl, tail: { steps: [], signal: args.signal } };
  }

  // (3) ENQUEUE the rest of the declared site map — the response does NOT await it (FR-002). On a
  //     steady-state signal the tail is ranked by the 012 demand curve when manifest+resolver are
  //     supplied (FR-008/009); otherwise declared order (FR-007).
  const tail = await enqueueTail({
    siteMap: args.siteMap,
    signal: args.signal,
    bg: args.bg,
    pipeline: args.pipeline,
    singleFlight: args.singleFlight,
    versions: args.versions,
    ...(args.warm ? { warm: args.warm } : {}),
    ...(args.manifest ? { manifest: args.manifest } : {}),
    ...(args.resolveArtifact ? { resolveArtifact: args.resolveArtifact } : {}),
  });

  return { previewUrl, tail };
}
