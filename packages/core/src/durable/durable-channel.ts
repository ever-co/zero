/**
 * Durable-execution CHANNEL — the bidirectional byte/event pipe of the 055 seam.
 * @ever-zero/core · packages/core/src/durable/durable-channel.ts
 *
 * Feature 055-durable-execution-providers (contracts/durable-execution-seam.ts, vendored).
 * Grounding: §67/§68/§71.6 (the `0` agent loop runs wherever the dashboard runs; the browser is
 * only the screen), §69 (durable, long-lived background jobs). FR-004, FR-007, FR-011; NFR-001.
 * Constitution P6 (the channel is a byte/event pipe that NEVER executes received bytes — job output
 * stays `Untrusted` until the §58 gate clears it; never an embedded frame), P8 (transport-agnostic).
 *
 * The `DurableChannel` is NOT a relay URL (NFR-001): `send` writes uplink bytes/events to the job,
 * `onMessage` yields downlink bytes/events from the job, `onClose` fires once with the terminal
 * reason. The LOCAL default (`process`) implements this as an in-process pipe (no socket) — see
 * {@link createInProcessDurablePipe}. A hosted adapter maps the channel onto its OWN publish/attach
 * legs via the OPTIONAL {@link DurableChannel.publishUrl}; a host's relay URL is one BINDING of
 * this channel, never a core field. NATIVE phrasing only — no product/runner name appears in this
 * core file.
 */

/** Why a durable job / channel ended (FR-004). Distinguishes clean completion from a crash/close. */
export type DurableEndedReason = "completed" | "crashed" | "closed";

/**
 * A single message on a {@link DurableChannel}. A byte chunk OR a typed event — transport-agnostic,
 * so a console PTY stream (bytes) and a structured job event (e.g. a rebake progress event) ride
 * the same channel. Byte payloads cross as `Uint8Array`; structured events as a tagged record. The
 * provider adapter owns wire encoding — the SWAP point (FR-007).
 */
export type DurableMessage =
  | { readonly kind: "bytes"; readonly data: Uint8Array }
  | { readonly kind: "event"; readonly name: string; readonly data?: Readonly<Record<string, unknown>> };

/**
 * A bidirectional byte/event stream handle (FR-007). The TRANSPORT-AGNOSTIC core of the seam: it is
 * NOT a relay URL. The channel NEVER executes received bytes (P6, FR-011) — it only carries them;
 * everything read off it stays `Untrusted<…>` until the §58 policy gate clears it.
 */
export interface DurableChannel {
  /** The job id this channel is bound to (channel-id match with the job handle's `id`). */
  readonly id: string;
  /** Always `true` — the channel is bidirectional (uplink + downlink). */
  readonly bidirectional: true;
  /** Write an uplink byte chunk / event to the job (e.g. stdin, a resize event, a control message). */
  send(data: DurableMessage): void;
  /** Subscribe to downlink byte chunks / events from the job. Returns an unsubscribe handle. */
  onMessage(listener: (msg: DurableMessage) => void): () => void;
  /** Fires ONCE when the channel closes, carrying the terminal reason (FR-004). Returns unsubscribe. */
  onClose(listener: (reason: DurableEndedReason) => void): () => void;
  /**
   * OPTIONAL hosted publish leg (the worker→host uplink for downlink frames). Present iff the
   * provider runs the job out-of-process and needs a publish endpoint. The local in-process default
   * omits it (NFR-001) — no core field is a relay URL except this optional binding.
   */
  readonly publishUrl?: string;
}

/**
 * The two linked ends of an in-process durable pipe (the creds-free LOCAL default's transport —
 * FR-006, NFR-001). `viewer` is what `attach(id)` returns to a caller; `job` is the side the job
 * body writes/reads. A message `send`t on one side is delivered to the OTHER side's `onMessage`
 * listeners — a real bidirectional pipe with zero sockets and `publishUrl === undefined`.
 */
export interface InProcessDurablePipe {
  /** The caller-facing end (returned by the local default's `attach`). */
  readonly viewer: DurableChannel;
  /** The job-facing end (the job body's stdin/stdout surface). */
  readonly job: DurableChannel;
  /** Close BOTH ends once with a terminal reason; later sends are dropped quietly. Idempotent. */
  close(reason: DurableEndedReason): void;
  /** Whether the pipe has been closed. */
  readonly closed: boolean;
}

/** One directional listener set of the in-process pipe (module-private). */
type Listener = (msg: DurableMessage) => void;
type CloseListener = (reason: DurableEndedReason) => void;

/**
 * Create the linked in-process pipe the creds-free `process` default uses (FR-006/FR-007, I2/I3).
 * Pure in-memory: no socket, no worker leg, `publishUrl` is `undefined` on BOTH ends. The pipe fans
 * out a single shared stream to every listener (the shipped CL-3 default: shared, not per-viewer).
 * The pipe NEVER interprets or executes the bytes/events it carries (P6).
 */
export function createInProcessDurablePipe(id: string): InProcessDurablePipe {
  let closed = false;
  let closedReason: DurableEndedReason | undefined;
  const toViewer = new Set<Listener>(); // messages the JOB sends → viewer listeners
  const toJob = new Set<Listener>(); // messages the VIEWER sends → job listeners
  const viewerClose = new Set<CloseListener>();
  const jobClose = new Set<CloseListener>();

  function makeEnd(outbound: Set<Listener>, inbound: Set<Listener>, closers: Set<CloseListener>): DurableChannel {
    return {
      id,
      bidirectional: true,
      send(msg: DurableMessage): void {
        if (closed) return; // a closed pipe drops quietly — never throws mid-teardown
        for (const l of [...outbound]) l(msg);
      },
      onMessage(listener: (msg: DurableMessage) => void): () => void {
        inbound.add(listener);
        return () => inbound.delete(listener);
      },
      onClose(listener: (reason: DurableEndedReason) => void): () => void {
        if (closed && closedReason !== undefined) {
          // Late subscriber to an already-closed pipe: fire once, immediately (never a dead channel).
          listener(closedReason);
          return () => {};
        }
        closers.add(listener);
        return () => closers.delete(listener);
      },
      // NOTE: `publishUrl` is deliberately ABSENT — the local default has no hosted publish leg (I2/I3).
    };
  }

  // viewer.send → job listeners (toJob); viewer.onMessage ← job.send (toViewer). And vice versa.
  const viewer = makeEnd(toJob, toViewer, viewerClose);
  const job = makeEnd(toViewer, toJob, jobClose);

  return {
    viewer,
    job,
    get closed(): boolean {
      return closed;
    },
    close(reason: DurableEndedReason): void {
      if (closed) return; // idempotent — onClose fires ONCE (FR-007)
      closed = true;
      closedReason = reason;
      for (const l of [...viewerClose]) l(reason);
      for (const l of [...jobClose]) l(reason);
      viewerClose.clear();
      jobClose.clear();
      toViewer.clear();
      toJob.clear();
    },
  };
}
