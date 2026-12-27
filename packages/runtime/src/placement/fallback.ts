/**
 * The downgrade/fallback path — resolve to 'server-edge' and emit a PlacementEvent (026, FR-012/16).
 *
 * Every refusal/downgrade of client execution resolves to the SERVER (`server-edge`) — the client
 * is never the fallback-of-record (FR-012, NFR-004) — and emits a `PlacementEvent` so the downgrade
 * is observable, never silent (FR-016). The visitor still receives a usable server-rendered page.
 *
 * Grounding: §12.1 (progressive enhancement → server fallback), FR-012/FR-016, NFR-004.
 */

import type {
  GatePass,
  PlacementDecision,
  PlacementEvent,
  PlacementReason,
  PlacementRequest,
} from './contracts.js';

/** A sink the runtime/observability layer (013/017) taps to record placement downgrades. */
export type PlacementEventSink = (event: PlacementEvent) => void;

/**
 * Build the server-edge fallback decision for a refusal/downgrade and emit its PlacementEvent.
 * `resolvedTo` is ALWAYS 'server-edge' (FR-012). `kind` is 'placement-refused' when the profile
 * never permitted the client tier (deny / not-allowlisted), else 'placement-downgrade'.
 */
export function fallbackToServer(
  cleared: GatePass,
  reason: PlacementReason,
  req: PlacementRequest,
  emit?: PlacementEventSink,
  at: string = new Date().toISOString(),
): PlacementDecision {
  const kind: PlacementEvent['kind'] = isRefusal(reason)
    ? 'placement-refused'
    : 'placement-downgrade';

  emit?.({
    kind,
    reason,
    resolvedTo: 'server-edge',
    routeId: req.routeId,
    clientId: req.clientId,
    at,
  });

  return { placement: 'server-edge', reason, cleared };
}

/**
 * A refusal is a policy decision the profile made up front (deny / required profile not
 * allowlisted); a downgrade is a runtime/capability shortfall at request time. The distinction
 * drives the PlacementEvent.kind for review (FR-016).
 */
export function isRefusal(reason: PlacementReason): boolean {
  return reason === 'denied-by-profile' || reason === 'profile-not-allowlisted';
}
