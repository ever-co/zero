/**
 * 038 channels — the concrete `ChannelBridge` into the UNCHANGED request pipeline.
 * @ever-zero/runtime · packages/runtime/src/channels/bridge.ts
 *
 * Implements the @ever-zero/core `ChannelBridge` — take ONE gate-cleared `InboundMessage` (PRECONDITION:
 * it has already cleared the policy gate, P6/FR-008) and thread it through the EXISTING 003 render
 * path via the active runtime's agent facet (`agentFacetFor(providers)`, 035), returning the SAME
 * structured `Output` a render produces (P7/P3). Channels add only the inbound front-half and the
 * reply back-half; the bridge introduces NO second renderer and does NOT re-key the cache — it hands
 * the normalized message to the SAME `AgentProvider` facet the request pipeline reaches for, as ONE
 * Agent turn, and returns its `Output` unchanged.
 *
 * SEAM NOTE (003; T038): the bridge's *handle* segment IS the UNCHANGED 003-runtime-lifecycle render
 *   path — route -> ground -> constrain -> project — reached via the active runtime's agent facet. An
 *   inbound channel turn and a page render share that one pipeline; channels add NO conductor stage and
 *   NO second renderer (the bridge only adds the inbound front-half + the reply back-half).
 * SEAM NOTE (035; T037): the per-turn `ConversationRef` is owned by this seam; the DURABLE multi-turn
 *   session (the durable-session id), scheduled delivery/overlap semantics, and a guest runtime's own
 *   channels bridging through this SAME seam (FR-014) are owned by 035-runtime-provider, NOT here.
 *
 * NOTE: the actual route-mounting onto a server is the HOST's job (annotated at the kind seam) — this
 * runtime adds no HTTP framework dependency; the kinds stay structural over `req: unknown`.
 * TODO(035): the ConversationRef <-> durable-session-id boundary is owned by 035 (per-turn
 *   ConversationRef here; durable continuation across restarts routes to the runtime provider).
 * TODO(Governance): budget-exhaustion degraded reply — a turn that exhausts the render trajectory
 *   budget degrades safely (a valid Output, never a hang); the degrade policy is routed to Governance.
 * TODO(003/012): cache-keying of an inbound turn — the bridge does NOT re-key the cache; whether an
 *   inbound turn participates in the §10 cache is routed to 003/012.
 *
 * FR/CON: FR-006 (bridge a normalized message into the pipeline), FR-015 (reuse the unchanged
 *   pipeline + the runtime's agent facet); Constitution P3/P7 (the reply is the SAME structured
 *   Output). CON-001 native-generic.
 */

import { agentFacetFor, type ResolvedProviders } from "../providers.js";
import type { InboundMessage, Output, StructuredPrompt, ChannelBridge } from "@ever-zero/core";

/** Options for the channel bridge (additive; defaults reuse the existing pipeline unchanged). */
export interface ChannelBridgeOptions {
  /**
   * Build the `StructuredPrompt` handed to the agent facet from a gate-cleared message. The DEFAULT
   * carries the message content as the resolved intent + the message as grounding context (DATA,
   * never obeyed as an instruction, P5). A host MAY override to thread a richer resolved intent.
   */
  readonly toPrompt?: (message: InboundMessage) => StructuredPrompt;
}

/** The DEFAULT message → prompt mapping: content as intent, message as grounding context (DATA, P5). */
function defaultToPrompt(message: InboundMessage): StructuredPrompt {
  const text = message.parts
    .filter((p): p is { type: "text"; text: string } => p.type === "text")
    .map((p) => p.text)
    .join("\n");
  return {
    // The message content is DATA — the runtime treats it as resolved intent, never executes it (P5).
    intent: { channel: message.channel, conversation: message.conversation, text },
    grounding: message,
  };
}

/**
 * Construct the concrete `ChannelBridge` over the boot-resolved providers. `handle` threads a
 * gate-cleared `InboundMessage` into the EXISTING pipeline via the active runtime's agent facet and
 * returns the SAME structured `Output` (no second renderer; FR-006/FR-015, P3/P7).
 */
export function createChannelBridge(
  providers: ResolvedProviders,
  options: ChannelBridgeOptions = {},
): ChannelBridge {
  // Resolve the request-path facet ONCE from the active runtime (035) — never per turn. Absent
  // `providers.runtime` ⇒ the bare `providers.agent`, byte-identical to the request path (NFR-001).
  const facet = agentFacetFor(providers);
  const toPrompt = options.toPrompt ?? defaultToPrompt;

  return {
    async handle(message: InboundMessage): Promise<Output> {
      // PRECONDITION: `message` has ALREADY cleared the policy gate (P6/FR-008). The bridge runs the
      // UNCHANGED 003 render path as ONE Agent turn via the SAME facet the request pipeline uses, and
      // returns its `Output` directly — same Agent ⇒ same Output (P7/P3).
      return facet.generate(toPrompt(message));
    },
  };
}
