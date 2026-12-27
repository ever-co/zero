/**
 * 038 channel seam — the `Untrusted<InboundMessage>` brand alias + `ChannelGuards` gate discipline.
 * @ever-zero/core · packages/core/src/channels/untrusted-inbound.ts
 *
 * Owns `UntrustedInboundMessage = Untrusted<InboundMessage>` (the 002 brand) and the inbound
 * `ChannelGuards` — the contract every implementation MUST honor so that "not-yet-gated" is
 * unrepresentable to the bridge. An inbound payload can only be unwrapped for `bridge.handle`
 * AFTER `assertGated` (driven by the policy-before-execution gate) yields an allow decision;
 * `assertAuthDeclared` rejects a kind with no auth strategy; `assertFailClosed` rejects any walk
 * result that is not `ok`. Vendored from the authoritative spec contract
 * `docs/specs/038-channels/contracts/channels.ts` (that copy is authoritative).
 *
 * FR/CON: FR-006 (gate before bridge), FR-008 (the gate every payload clears), FR-009 (auth
 *   declared + fail-closed); Constitution P6 (Untrusted + policy gate before anything executes),
 *   P5 (content is data, never a prompt), P9 (least privilege).
 *   Interface-only — NO messaging-product / guest-runtime name (CON-001, native-generic band).
 */

import type { Untrusted } from "../untrusted.js";
import type { InboundMessage } from "./inbound-message.js";
import type { ChannelAuthResult } from "./auth.js";
import type { ChannelKind } from "./channel-kind.js";

/** Inbound payload branded with the existing core `Untrusted<T>` (002): must clear the gate. */
export type UntrustedInboundMessage = Untrusted<InboundMessage>;

/**
 * Inbound guards every implementation MUST honor (mirrored in channels.schema.json):
 *  - a channel kind with an EMPTY `authStrategies` list is INVALID and MUST NOT mount (P9).
 *  - an auth walk that all-skips or any-rejects MUST yield 401 with NO handle — never fail open.
 *  - an `InboundMessage` MUST be `Untrusted` and clear the gate BEFORE `bridge.handle` (P5/P6) —
 *    `assertGated` is the SINGLE sanctioned unwrap, called only after an allow decision.
 *  - (additionally) an unresolvable manifest secret NAME MUST fail loudly at boot (FR-011).
 */
export interface ChannelGuards {
  /** Throws on empty/missing `authStrategies` (FR-009, P9). */
  assertAuthDeclared(kind: ChannelKind): void;
  /** Throws unless `ok === true` — fail-closed, before any handle (FR-009). */
  assertFailClosed(result: ChannelAuthResult): void;
  /** Throws unless the policy gate cleared it; returns the unbranded message for the bridge. */
  assertGated(message: UntrustedInboundMessage): InboundMessage;
}
