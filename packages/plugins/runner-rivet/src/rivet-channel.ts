/**
 * adaptRivetConnectionToChannel — Rivet's WS event stream as a transport-agnostic DurableChannel.
 * @ever-zero/plugin-runner-rivet · packages/plugins/runner-rivet/src/rivet-channel.ts
 *
 * Feature 055-durable-execution-providers (contracts/runner-rivet.ts, R4/R6). FR-007 (attach
 * returns a byte/event pipe, NOT a relay URL), FR-011/P6 (the channel CARRIES bytes, never
 * executes them — job output stays `Untrusted` until the §58 gate), NFR-001 (the optional
 * `publishUrl` is the ONLY hosted-leg binding; the core seam holds no relay URL).
 *
 * The load-bearing mapping that proves Rivet's WebSocket streaming maps CLEANLY onto the seam:
 * the actor's bidirectional event stream IS the channel — `send` forwards uplink, `onMessage`
 * subscribes downlink, `onClose` mirrors the stream close ONCE.
 */

import type { DurableChannel, DurableEndedReason, DurableMessage } from "@ever-zero/core";
import type { RivetActorConnection } from "./rivet-surface.js";

/**
 * Adapt a live {@link RivetActorConnection} into a {@link DurableChannel} (FR-007). A hosted
 * deployment MAY pass the actor's publish endpoint as the channel's OPTIONAL `publishUrl` so a
 * separate worker leg can publish downlink frames; the plain client-side attach omits it.
 */
export function adaptRivetConnectionToChannel(
  id: string,
  conn: RivetActorConnection,
  publishUrl?: string,
): DurableChannel {
  let closed = false;
  return {
    id,
    bidirectional: true,
    send(data: DurableMessage): void {
      if (closed) return; // a closed stream drops quietly — never throws mid-teardown
      conn.send(data);
    },
    onMessage(listener: (msg: DurableMessage) => void): () => void {
      // Pass-through subscription: bytes/events are CARRIED to listeners, never interpreted (P6).
      return conn.onMessage(listener);
    },
    onClose(listener: (reason: DurableEndedReason) => void): () => void {
      let fired = false; // each subscriber hears the terminal reason exactly ONCE (FR-007)
      return conn.onClose((reason) => {
        closed = true; // later sends drop quietly
        if (fired) return;
        fired = true;
        listener(reason);
      });
    },
    ...(publishUrl !== undefined ? { publishUrl } : {}),
  };
}
