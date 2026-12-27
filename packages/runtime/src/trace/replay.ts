/**
 * Replay (§15.2, NFR-002): reproduce a response from its trace.
 *
 * Determinism is the contract: for a fixed (intent, dataVersion, seed) the PROJECTED output is
 * reproducible (Constitution P3). Replay reconstructs the RenderRequest + grounding snapshot from a
 * trace and re-runs the deterministic tail (cache probe → project). It MUST yield byte-identical
 * output to the original serve when the data/model/kit versions still match.
 *
 * Grounding: §15.2, NFR-002, Constitution P3. Nothing invented.
 */

import type {
  Audience,
  GenerationTrace,
  GroundingSnapshot,
  RenderRequest,
  Requester,
  VisitorClass,
} from "../types.js";

/**
 * The set of audiences that map back to a HUMAN requester on replay — `human-html` (a browser) and
 * `crawler` (indexable shared HTML). Every other audience is an agent surface. Named once so the
 * mapping lives in exactly one place (DRY) and matches `audience/classify.ts`.
 */
const HUMAN_AUDIENCES: ReadonlySet<Audience> = new Set<Audience>(["human-html", "crawler"]);

/** Map a trace's projection audience back to the requester it was served for (DRY helper). */
export function requesterForAudience(audience: Audience): Requester {
  return HUMAN_AUDIENCES.has(audience) ? "human" : "agent";
}

/** Reconstruct the RenderRequest a trace was produced from (audience + intent + seed are exact). */
export function requestFromTrace(
  trace: GenerationTrace,
  route: string,
  visitorClass: VisitorClass,
): RenderRequest {
  return {
    route,
    intent: trace.intent,
    audience: trace.audience,
    visitorClass,
    requester: requesterForAudience(trace.audience),
    seed: trace.seed,
  };
}

/** Reconstruct the grounding snapshot a trace pinned (the data the response drew from). */
export function snapshotFromTrace(trace: GenerationTrace): GroundingSnapshot {
  return trace.groundingSnapshot;
}

/** The three world versions a replay is checked against (data / model / kit). */
export interface ReplayVersions {
  dataVersion: string;
  modelVersion: string;
  kitVersion: string;
}

/** Which version(s) drifted, making a trace no longer byte-exact replayable. */
export type ReplayDriftField = "dataVersion" | "modelVersion" | "kitVersion";

/**
 * The replay precondition: the trace can reproduce the response EXACTLY only while the data, model,
 * and kit versions still match the current world. If any moved, replay would re-generate under new
 * inputs (still deterministic for the NEW versions, but not byte-identical to the old serve).
 */
export function isReplayable(
  trace: GenerationTrace,
  current: ReplayVersions,
): boolean {
  return replayDrift(trace, current).length === 0;
}

/**
 * The fields that have DRIFTED between a trace and the current world (empty when fully replayable).
 * Surfaces *which* version moved so a caller can explain why a replay would re-generate rather than
 * reproduce byte-for-byte — the diagnostic complement of {@link isReplayable} (additive).
 */
export function replayDrift(
  trace: GenerationTrace,
  current: ReplayVersions,
): ReplayDriftField[] {
  const drift: ReplayDriftField[] = [];
  if (trace.dataVersion !== current.dataVersion) drift.push("dataVersion");
  if (trace.modelVersion !== current.modelVersion) drift.push("modelVersion");
  if (trace.kitVersion !== current.kitVersion) drift.push("kitVersion");
  return drift;
}

// ---------------------------------------------------------------------------
// Executable replay (§15.2, NFR-002, FR-024): re-run the deterministic tail.
// ---------------------------------------------------------------------------

/**
 * The `Accept` header that maps a trace's projection audience back to a request that resolves to the
 * SAME audience — the inverse of `audience/classify.ts`. `crawler`/`human-html` both come from a
 * browser-shaped `text/html` request; the agent surfaces each pin their own content type so the
 * replayed request re-resolves to the exact audience the trace was projected for.
 */
const ACCEPT_FOR_AUDIENCE: Readonly<Record<Audience, string>> = {
  "human-html": "text/html",
  crawler: "text/html",
  "agent-md": "text/markdown",
  "agent-json": "application/json",
  mcp: "application/json",
};

/** Options that pin a replay to the exact origin/route/query the original request carried. */
export interface ReplayRequestOptions {
  /** The origin the original request was served from (default `https://replay.local`). */
  origin?: string;
  /**
   * The route path the trace was served for. A trace pins the resolved INTENT, not the raw URL, so the
   * caller supplies the stable route (e.g. `"/jobs"`) it recorded alongside the trace. The intent's
   * `filters` are re-appended as the query string so the replayed request re-resolves to the same key.
   */
  route: string;
}

/**
 * Reconstruct the exact HTTP {@link Request} a trace was produced from: the recorded route, the
 * intent's `filters` re-serialized as a stable (key-sorted) query string, and an `Accept` header that
 * re-resolves to the trace's projection audience. Deterministic — the same trace always yields the
 * same request — so re-serving it drives the runtime's deterministic tail (cache probe → project).
 */
export function httpRequestFromTrace(
  trace: GenerationTrace,
  options: ReplayRequestOptions,
): Request {
  const origin = options.origin ?? "https://replay.local";
  const url = new URL(options.route, origin);
  const filters = trace.intent.filters ?? {};
  // Sort so the query is stable regardless of object key order (byte-identical URL across replays).
  for (const key of Object.keys(filters).sort()) {
    url.searchParams.set(key, filters[key]!);
  }
  return new Request(url, { headers: { accept: ACCEPT_FOR_AUDIENCE[trace.audience] } });
}

/** The minimal serve seam a replay drives — satisfied by `Runtime.handle` (no import cycle). */
export type ReplayHandle = (req: Request) => Promise<Response>;

/** The outcome of an executable replay: the drift preconditions plus the re-served response. */
export interface ReplayResult {
  /** Which version(s) drifted; empty ⇒ the replay is expected to be byte-identical (§15.2, NFR-002). */
  readonly drift: ReplayDriftField[];
  /** True when no version drifted — the replayed body MUST equal the original serve. */
  readonly replayable: boolean;
  /** The response produced by re-running the deterministic tail through the live `handle`. */
  readonly response: Response;
}

/**
 * Execute a stored trace: reconstruct the request it was produced from and RE-RUN the deterministic
 * tail (cache probe → project) through the live runtime `handle`, returning the reproduced response
 * (FR-024, NFR-002, Constitution P3). This closes the load-bearing replay guarantee — that a stored
 * trace actually reproduces the projected output — as an executable round-trip, not merely "the fields
 * can be rebuilt". When the data/model/kit versions still match (`result.replayable`), the response
 * body MUST be byte-identical to the original serve; when a version has drifted, replay re-generates
 * under the NEW inputs (still deterministic for those versions) and `result.drift` names what moved.
 *
 * The runtime seam is passed in (any `Runtime.handle`) so this stays a pure trace→request→serve
 * function with NO dependency on `createRuntime` (avoids an import cycle; a test or the improve loop
 * supplies the live handle).
 *
 * @throws never — a drifted trace is a normal result (inspect `drift`), not an error.
 */
export async function replayTrace(
  trace: GenerationTrace,
  current: ReplayVersions,
  handle: ReplayHandle,
  options: ReplayRequestOptions,
): Promise<ReplayResult> {
  const drift = replayDrift(trace, current);
  const request = httpRequestFromTrace(trace, options);
  const response = await handle(request);
  return { drift, replayable: drift.length === 0, response };
}
