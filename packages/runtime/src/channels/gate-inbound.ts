/**
 * 038 channels — the policy-before-execution gate wrapper for inbound payloads.
 * @ever-zero/runtime · packages/runtime/src/channels/gate-inbound.ts
 *
 * The load-bearing gate-before-handle step. An `Untrusted<InboundMessage>` can be unwrapped for the
 * bridge ONLY AFTER the AGENTIC `PolicyGateHook` seam (`@ever-zero/core/agentic` gate) returns an ALLOW
 * decision (P6/FR-008). This module CONSUMES the gate (it calls `check()` / uses `ALLOW_ALL_GATE` in
 * tests); it does NOT implement policy — 016 owns the impl, injected at boot. The unwrap is modelled
 * so a "not-yet-gated" message is unrepresentable to `bridge.handle`: `assertGated` is the SINGLE
 * sanctioned unwrap and it is reachable only after `gateInbound` returns an allow. Message content is
 * DATA, never a prompt (P5).
 *
 * FR/CON: FR-008 (clear the policy gate before handing the message to the bridge); Constitution
 *   P5 (never execute injected instructions), P6 (Untrusted + gate before anything executes).
 *   CON-001 native-generic.
 */

import { unwrap } from "@ever-zero/core";
import type {
  PolicyGateHook,
  GateDecision,
  InboundMessage,
  UntrustedInboundMessage,
  ChannelAuthResult,
  ChannelKind,
} from "@ever-zero/core";
import { assertAuthDeclared } from "./auth-walk.js";

/** The outcome of clearing the policy gate for one inbound payload (FR-008). */
export type GateInboundResult =
  | { readonly ok: true; readonly message: InboundMessage }
  | { readonly ok: false; readonly reason?: string };

/**
 * The §58 access the inbound path asks the gate to clear BEFORE the bridge handles a delivery. An
 * inbound message is gated as a render-time primitive access (modelled as a `tool` access keyed by
 * the channel), so the SAME policy gate that clears tool/skill/memory access clears inbound payloads.
 */
function inboundAccess(channel: string): { kind: "tool"; tool: string } {
  return { kind: "tool", tool: `channel:${channel}` };
}

/**
 * Clear the policy gate for an `Untrusted<InboundMessage>` (FR-008/P6). Calls `gate.check(...)`; on an
 * ALLOW decision it returns the unbranded `InboundMessage` for the bridge; on a deny it returns
 * `{ ok: false, reason }` and NO message is unwrapped (the bridge is never reached). This is the only
 * place an inbound payload is unwrapped on the happy path.
 */
export async function gateInbound(
  message: UntrustedInboundMessage,
  gate: PolicyGateHook,
): Promise<GateInboundResult> {
  // Peek the channel WITHOUT laundering the brand: read-only field access on the untrusted value.
  const channel = (message as unknown as { channel: string }).channel;
  const decision: GateDecision = await gate.check(inboundAccess(channel));
  if (decision.allow !== true) {
    return { ok: false, reason: decision.reason };
  }
  // ALLOW ⇒ the single sanctioned unwrap (assertGated discipline): the message is cleared.
  return { ok: true, message: unwrap(message) };
}

/**
 * The inbound `ChannelGuards` bound to a concrete policy gate. `assertGated` is the SINGLE sanctioned
 * unwrap (it is async because clearing the gate is async); `assertAuthDeclared` rejects a kind with
 * no auth strategy; `assertFailClosed` rejects any walk result that is not `ok`.
 */
export interface BoundChannelGuards {
  assertAuthDeclared(kind: ChannelKind): void;
  assertFailClosed(result: ChannelAuthResult): void;
  /** Throws unless the policy gate cleared it; returns the unbranded message for the bridge. */
  assertGated(message: UntrustedInboundMessage): Promise<InboundMessage>;
}

/** Build the inbound `ChannelGuards` bound to a concrete policy gate (the gate-before-handle discipline). */
export function makeChannelGuards(gate: PolicyGateHook): BoundChannelGuards {
  return {
    assertAuthDeclared,
    assertFailClosed(result: ChannelAuthResult): void {
      if (!result.ok) {
        throw new Error(
          `inbound auth failed closed (status ${result.status})${result.reason ? `: ${result.reason}` : ""}`,
        );
      }
    },
    async assertGated(message: UntrustedInboundMessage): Promise<InboundMessage> {
      const gated = await gateInbound(message, gate);
      if (!gated.ok) {
        throw new Error(`inbound payload denied by the policy gate${gated.reason ? `: ${gated.reason}` : ""}`);
      }
      return gated.message;
    },
  };
}
