/**
 * @ever-zero/client · src/result.ts — the non-streaming response envelope + provenance (P5/P6).
 *
 * Feature: 040-client-sdk · Product: framework (native-generic). Role: the typed shape a one-shot
 * `fetch`/`send` resolves with — branded-`Untrusted` `data` (P6) plus `Provenance` (P5). Output is
 * grounded + traceable, never a fabricated/ungrounded claim. The SDK marks; it never clears the gate.
 *
 * VENDORED CONTRACT authoritative (docs/specs/040-client-sdk/contracts/client-sdk.ts). The contract
 *   `EverResponse` + `Provenance` supersede the older `TurnResult` vocabulary (FR-014). The barrel
 *   (`./index.ts`) re-exports these types so the public surface stays byte-aligned.
 *
 * @ever-zero/core is imported TYPES ONLY (NFR-002, P12): `Output`/`Untrusted` are compile-time wire types.
 *
 * Constitution: P5 (output carries provenance; never fabricate), P6 (Untrusted until the gate clears).
 */

import type { Output, Untrusted } from "@ever-zero/core";
import type { Audience, ResourceRef } from "./audience.js";

/** Provenance for a structured response — output is grounded + traceable, never ungrounded (P5). */
export interface Provenance {
  readonly model?: string;
  readonly dataVersion?: string;
  readonly seed?: number;
  readonly cacheHit?: boolean;
  /** Sources the response was grounded in (P5). */
  readonly sources?: readonly string[];
}

/**
 * A non-streaming response. For `audience: "json"` the `data` is the branded core `Output`
 * (`Untrusted<...>`) — the consumer MUST clear the policy gate before trusting/executing it (P6).
 * For `audience: "html" | "markdown"` the `data` is the raw projected text (`Untrusted<string>` —
 * inert, never auto-embedded). `provenance` accompanies every response.
 */
export interface EverResponse<T = Output> {
  readonly audience: Audience;
  readonly resource: ResourceRef;
  /** The projected payload — ALWAYS branded Untrusted until the consumer clears the gate (P6). */
  readonly data: T extends Output ? Output : Untrusted<T>;
  readonly provenance: Provenance;
  /** Raw HTTP-ish status the transport observed (e.g. 200). */
  readonly status: number;
}
