/**
 * adaptTemporalToChannel — the relay-bound DurableChannel over a Temporal Workflow handle.
 * @ever-zero/plugin-runner-temporal · packages/plugins/runner-temporal/src/temporal-channel.ts
 *
 * Feature 055-durable-execution-providers (contracts/runner-temporal.ts, T4/T6). FR-007a, FR-011,
 * NFR-001. Constitution P6 (the channel CARRIES bytes, never executes them — output stays
 * `Untrusted` until the §58 gate).
 *
 * *** THE KEY NUANCE (the load-bearing design point) ***: unlike a native WebSocket backend,
 * Temporal is a durable ORCHESTRATION/LIFECYCLE engine, NOT a byte-stream transport. So the
 * channel BINDS ITS BYTE TRANSPORT TO THE HOST RELAY: `relayPublishUrl` becomes the channel's
 * OPTIONAL `publishUrl` (the Worker hosting the agent publishes downlink stdout frames to the
 * relay; the viewer reads them off the same relay channel id — the relay leg is the HOST's, this
 * adapter only carries its address). Inbound uplink (`DurableChannel.send`) rides Temporal SIGNALS
 * (`handle.signal('input', …)` for bytes, `handle.signal('control', …)` for events); `onClose`
 * fires from the Workflow Execution's terminal status. Temporal supplies the durable lifecycle
 * (start / retry / heartbeat / terminate); the relay supplies the byte stream — exactly what the
 * transport-agnostic seam allows. The relay URL is NEVER a core seam field (NFR-001).
 */

import type { DurableChannel, DurableEndedReason, DurableMessage } from "@ever-zero/core";
import type { TemporalWorkflowHandle } from "./temporal-surface.js";

/** The Signal name uplink BYTES ride (stdin — the KEY NUANCE: stdin via Signals, T4). */
export const TEMPORAL_INPUT_SIGNAL = "input";

/** The Signal name uplink EVENTS ride (resize/control messages). */
export const TEMPORAL_CONTROL_SIGNAL = "control";

/** Map a `WorkflowExecutionStatus` name onto the channel's terminal reason (→ `onClose`). */
export function endedReasonOfWorkflowStatus(status: string | undefined): DurableEndedReason | undefined {
  switch ((status ?? "").toUpperCase()) {
    case "COMPLETED":
      return "completed";
    case "FAILED":
    case "TIMED_OUT":
      return "crashed";
    case "CANCELLED":
    case "CANCELED":
    case "TERMINATED":
      return "closed";
    default:
      return undefined; // RUNNING / CONTINUED_AS_NEW / unknown ⇒ not terminal (NFR-007)
  }
}

/** Options for {@link adaptTemporalToChannel} (poll cadence is a host/test knob). */
export interface AdaptTemporalToChannelOptions {
  /**
   * How the adapter learns the Workflow reached a terminal status (fires `onClose`). Default: a
   * `describe()` poll every `closePollMs`; a host with a push signal injects `0` to disable
   * polling and drives `notifyClosed` itself.
   */
  readonly closePollMs?: number;
}

/** The adapted channel plus the host-side driver hooks (additive — the seam sees a DurableChannel). */
export interface TemporalBoundChannel extends DurableChannel {
  /** Deliver a downlink message read off the relay leg to this channel's subscribers (host wiring). */
  deliver(msg: DurableMessage): void;
  /** Mark the channel closed with a terminal reason (host wiring / the describe poll). */
  notifyClosed(reason: DurableEndedReason): void;
  /** Stop the internal describe-poll (idempotent; also called on close). */
  dispose(): void;
}

/**
 * Adapt a live {@link TemporalWorkflowHandle} into a relay-bound {@link DurableChannel} (FR-007a).
 * `relayPublishUrl` is REQUIRED for a hosted Temporal provider — the byte transport has no other
 * binding (an in-process binding does not apply to a distributed Worker); it lands on the
 * channel's OPTIONAL `publishUrl`, never a core field (T4, NFR-001).
 */
export function adaptTemporalToChannel(
  id: string,
  handle: TemporalWorkflowHandle,
  relayPublishUrl: string,
  options: AdaptTemporalToChannelOptions = {},
): TemporalBoundChannel {
  if (typeof relayPublishUrl !== "string" || relayPublishUrl.trim().length === 0) {
    throw new TypeError(
      "adaptTemporalToChannel: relayPublishUrl is required — the byte transport of a hosted " +
        "workflow-engine channel binds to the host relay (FR-007a); it has no other binding",
    );
  }
  const messageListeners = new Set<(msg: DurableMessage) => void>();
  const closeListeners = new Set<(reason: DurableEndedReason) => void>();
  let closed = false;
  let closedReason: DurableEndedReason | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;

  function notifyClosed(reason: DurableEndedReason): void {
    if (closed) return; // fire ONCE (FR-007)
    closed = true;
    closedReason = reason;
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
    for (const l of [...closeListeners]) l(reason);
    closeListeners.clear();
    messageListeners.clear();
  }

  const pollMs = options.closePollMs ?? 2_000;
  if (pollMs > 0) {
    timer = setInterval(() => {
      void handle
        .describe()
        .then(({ status }) => {
          const reason = endedReasonOfWorkflowStatus(status?.name);
          if (reason !== undefined) notifyClosed(reason);
        })
        .catch(() => {
          /* a transient describe failure NEVER ends the job (NFR-007) */
        });
    }, pollMs);
    // Never hold the host process open just to watch for a terminal status.
    (timer as { unref?: () => void }).unref?.();
  }

  return {
    id,
    bidirectional: true,
    // The Worker→relay publish leg the job body publishes downlink frames to (T4; NFR-001 — the
    // relay URL is this OPTIONAL binding, never a core seam field).
    publishUrl: relayPublishUrl,
    send(msg: DurableMessage): void {
      if (closed) return; // a closed channel drops quietly
      // Uplink rides SIGNALS (the KEY NUANCE): bytes → 'input', events → 'control' (T4).
      if (msg.kind === "bytes") {
        void handle.signal(TEMPORAL_INPUT_SIGNAL, msg.data).catch(() => {});
      } else {
        void handle.signal(TEMPORAL_CONTROL_SIGNAL, { name: msg.name, data: msg.data }).catch(() => {});
      }
    },
    onMessage(listener: (msg: DurableMessage) => void): () => void {
      messageListeners.add(listener);
      return () => messageListeners.delete(listener);
    },
    onClose(listener: (reason: DurableEndedReason) => void): () => void {
      if (closed && closedReason !== undefined) {
        listener(closedReason); // late subscriber: fire once, immediately
        return () => {};
      }
      closeListeners.add(listener);
      return () => closeListeners.delete(listener);
    },
    deliver(msg: DurableMessage): void {
      if (closed) return;
      // Downlink frames read off the relay are CARRIED to subscribers, never executed (P6, T6).
      for (const l of [...messageListeners]) l(msg);
    },
    notifyClosed,
    dispose(): void {
      if (timer !== undefined) clearInterval(timer);
      timer = undefined;
    },
  };
}
