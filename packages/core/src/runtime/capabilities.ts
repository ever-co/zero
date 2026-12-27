/**
 * `RuntimeCapabilities` / `CapabilityState` — the honest runtime-capabilities descriptor (035).
 * @ever-zero/core · packages/core/src/runtime/capabilities.ts
 *
 * Role: the introspectable, HONEST record of which facets a runtime provides. The request-path
 *   facet is ALWAYS present; sessions/channels/schedules are optional and each reports provided /
 *   not-provided HONESTLY — an unsupported capability is a typed "not provided," never faked or
 *   silently no-oped.
 *
 * FR/CON: FR-013 (introspectable, honest capabilities; honest-seams rule). The native runtime today
 *   reports sessions/channels/schedules all `{ provided: false }`.
 *
 * TODO(035 CL-1): capabilities-descriptor shape — this lands the DECLARATIVE manifest variant (a
 *   static `RuntimeCapabilities` record on the provider) rather than a runtime-queried method; a
 *   provided facet MAY also be discovered structurally (the facet object is present). Confirm
 *   whether a queried form is additionally wanted in a later phase (research.md CL-1).
 */

/**
 * A single facet's honest state: provided (with optional detail) or explicitly not (FR-013).
 * The two variants are a discriminated union on `provided` so an unsupported facet is a TYPED
 * `{ provided: false }`, never `undefined` and never a thrown error.
 */
export type CapabilityState =
  | { readonly provided: true; readonly detail?: Record<string, unknown> }
  | { readonly provided: false; readonly reason?: string };

/**
 * Which facets a runtime provides (FR-013). The request-path facet is ALWAYS present (`request:
 * true`); sessions/channels/schedules are optional and each reports provided / not-provided
 * honestly.
 */
export interface RuntimeCapabilities {
  /** Always true — every runtime exposes the request-path facet. */
  readonly request: true;
  readonly sessions: CapabilityState;
  readonly channels: CapabilityState;
  readonly schedules: CapabilityState;
}

/** Construct a typed "not provided" capability state (honest-seams helper; FR-013). */
export function notProvided(reason?: string): CapabilityState {
  return reason === undefined ? { provided: false } : { provided: false, reason };
}

/** Construct a typed "provided" capability state, with optional detail (FR-013). */
export function provided(detail?: Record<string, unknown>): CapabilityState {
  return detail === undefined ? { provided: true } : { provided: true, detail };
}
