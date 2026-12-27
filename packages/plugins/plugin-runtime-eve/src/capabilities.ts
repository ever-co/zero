/**
 * @ever-zero/plugin-runtime-eve · capabilities.ts — the honest `RuntimeCapabilities` for Eve (043).
 *
 * Role: compute the introspectable, HONEST capabilities descriptor per run mode — request-path is
 *   ALWAYS provided; sessions are durable (Eve owns durable session→turn→step conversations);
 *   channels are provided in every mode (Eve serves its eight inbound channels itself); schedules are
 *   MODE-AWARE — Ever Zero-supervised Nitro firing under `subprocess`, HONESTLY reported as host-fired
 *   under `attach`/`remote` (CL-4). An unsupported/mode-limited capability surfaces as a typed
 *   {@link notProvided}, never faked or silently no-oped.
 *
 * FR/CON: FR-009/FR-013 (honest capabilities per mode; honest-seams), acceptance #8/#9, CL-4
 *   (schedules under attach/remote = present-but-host-fired), Constitution P8 (a swappable plugin
 *   reports its surface truthfully), Principle 5 spirit (never assert a capability that isn't real).
 *
 * THIS UNIT (U3 — materialize hand-off + capabilities): `capabilitiesFor` lands here (T022),
 *   computed PURELY over the resolved {@link EveConfig} (creds-free, deterministic). The runtime
 *   getter (T030) delegates to this.
 */

import type { RuntimeCapabilities } from "@ever-zero/core";
// `provided` is re-exported from @ever-zero/core under an unambiguous alias (the helper minted in 035).
import { runtimeCapabilityProvided as provided } from "@ever-zero/core";
import type { EveConfig } from "./config.js";

/**
 * Compute Eve's honest {@link RuntimeCapabilities} for the resolved config/run mode (FR-013), PURE
 * over the {@link EveConfig} (no service, no creds, no I/O):
 *   - `request`: ALWAYS `true` — every runtime exposes the request-path facet (035 invariant).
 *   - `sessions`: ALWAYS provided with `{ durable: true }` — Eve owns durable conversations that span
 *     turns/runs/steps; the durability is HONEST detail, not a fake.
 *   - `channels`: ALWAYS provided — Eve serves its eight inbound channels itself in every mode; the
 *     enabled set is wired by the channels-bridge (T027) and surfaced as detail.
 *   - `schedules`: MODE-AWARE — `subprocess` fires them via the Ever Zero-supervised Nitro runner
 *     (`firedBy: "ever-supervised"`); `attach`/`remote` report them present-but-`firedBy: "host"`
 *     (the external service owns the scheduler — CL-4). Never silently dropped, never faked.
 *
 * Deterministic: identical config ⇒ identical descriptor.
 */
export function capabilitiesFor(config: EveConfig): RuntimeCapabilities {
  const subprocess = config.mode === "subprocess";

  return {
    request: true,
    // Eve's durable session→turn→step survives restarts; surfaced honestly as durable.
    sessions: provided({ durable: true }),
    // Eve serves its eight channels itself in every mode (bridged onto 038 when it lands; CL-3).
    channels: provided({ servedBy: "eve" }),
    // CL-4: subprocess = Ever Zero-supervised Nitro firing; attach/remote = the host fires them.
    schedules: provided({ firedBy: subprocess ? "ever-supervised" : "host" }),
  };
}
