/**
 * The small Ever Zero-owned relay: process PTY ↔ WebSocket byte stream (§67).
 *
 * The browser renders the streamed Ink TUI with wterm (real selection/copy/find). The relay is a
 * BYTE relay — it does not parse or generate markup; it pumps raw bytes both ways and owns the
 * liveness signalling. Its single load-bearing responsibility (Edge Cases) is that the session
 * `status` always reflects the real condition — `exited` / `crashed` / `disconnected` — so the
 * project view never appears frozen. Reconnection re-attaches the byte stream to the same PTY.
 */
import { EventEmitter } from 'node:events';

import type { PtyHandle, PtyStatus } from './pty.js';

/** Session status as the dashboard surfaces it (PTY lifecycle + the socket-connection dimension). */
export type ConsoleStatus = 'starting' | 'live' | 'exited' | 'crashed' | 'disconnected';

/** The minimal socket surface the relay needs — satisfied by `ws`, a WebSocketStream, or a stub. */
export interface RelaySocket {
  /** Send output bytes to the browser. */
  send(data: Uint8Array): void;
  /** Receive input bytes (keystrokes) from the browser. Returns an unsubscribe fn. */
  onMessage(listener: (data: Uint8Array) => void): () => void;
  /** Notified when the browser disconnects. Returns an unsubscribe fn. */
  onClose(listener: () => void): () => void;
  close(): void;
}

/** A live console session: the PTY relayed to a socket, with a status the view can trust. */
export interface StreamedConsoleSession {
  readonly projectName: string;
  readonly pid: number;
  status(): ConsoleStatus;
  /** The wterm byte-stream endpoint URL (the PTY relay), for the browser to connect to. */
  readonly socketUrl: string;
  onStatus(listener: (status: ConsoleStatus) => void): () => void;
  /** Attach (or re-attach, on reconnect) a browser socket to this session's PTY. */
  attach(socket: RelaySocket): void;
  stop(): void;
}

/** How much PTY output the relay holds while no socket is attached (oldest chunks drop first). */
export const MAX_HELD_BYTES = 256 * 1024;

/** Console states from which no further transition is possible (the process has terminated). */
const TERMINAL_CONSOLE_STATUSES = new Set<ConsoleStatus>(['exited', 'crashed']);

/** Does this console status mean the underlying process has terminated (cleanly or not)? */
export function isTerminalConsoleStatus(status: ConsoleStatus): boolean {
  return TERMINAL_CONSOLE_STATUSES.has(status);
}

/** Map the PTY lifecycle to the console status (the socket dimension is layered on top). */
function fromPty(status: PtyStatus): ConsoleStatus {
  return status; // 'starting' | 'live' | 'exited' | 'crashed' are shared verbatim by design.
}

/**
 * Build a relay session over a spawned PTY. The PTY is already live; `socketUrl` is where the
 * browser connects. Call `attach(socket)` for each (re)connection.
 *
 * The relay owns the trustworthy `status` (Edge Cases): terminal PTY states are sticky, a dropped
 * browser shows `disconnected` (never frozen), and a reconnect to a still-live PTY recovers `live`.
 * After {@link StreamedConsoleSession.stop} the session is inert — a late `attach` is ignored and the
 * presented socket is closed so a stray reconnection cannot drive a killed PTY.
 */
export function createRelay(pty: PtyHandle, socketUrl: string): StreamedConsoleSession {
  const bus = new EventEmitter();
  // The session is single-socket, but reconnects + status subscribers can stack; lift the default
  // 10-listener cap so a long-lived session never emits a spurious MaxListenersExceededWarning.
  bus.setMaxListeners(0);
  let status: ConsoleStatus = fromPty(pty.status());
  let current: { socket: RelaySocket; off: Array<() => void> } | undefined;
  let stopped = false;

  const setStatus = (next: ConsoleStatus): void => {
    if (status === next) return;
    // Terminal process states (exited/crashed) are sticky; a later disconnect does not overwrite them.
    if (TERMINAL_CONSOLE_STATUSES.has(status) && next === 'disconnected') return;
    status = next;
    bus.emit('status', next);
  };

  // PTY output → socket; PTY lifecycle → status. Output with no socket attached (the first prompt,
  // which usually lands before the browser's upgrade completes, or what prints during a reconnect)
  // is held, newest MAX_HELD_BYTES kept, and flushed to the next socket: a console never opens blank.
  const held: Uint8Array[] = [];
  let heldBytes = 0;
  const offPtyData = pty.onData((chunk) => {
    if (current) return current.socket.send(chunk);
    held.push(chunk);
    heldBytes += chunk.byteLength;
    while (heldBytes > MAX_HELD_BYTES && held.length > 1) heldBytes -= held.shift()!.byteLength;
  });
  const offPtyStatus = pty.onStatus((s) => setStatus(fromPty(s)));

  const detach = (): void => {
    current?.off.forEach((fn) => fn());
    current = undefined;
  };

  const attach = (socket: RelaySocket): void => {
    // Once stopped, the PTY is gone — never wire a new socket to it; close the stray socket instead.
    if (stopped) {
      socket.close();
      return;
    }
    detach();
    const offMsg = socket.onMessage((data) => pty.write(data));
    const offClose = socket.onClose(() => {
      // A dropped browser connection is `disconnected` while the PTY keeps running — never frozen.
      if (!TERMINAL_CONSOLE_STATUSES.has(status)) setStatus('disconnected');
      detach();
    });
    current = { socket, off: [offMsg, offClose] };
    for (const chunk of held.splice(0)) socket.send(chunk);
    heldBytes = 0;
    // Re-attaching a live PTY resumes streaming; reflect the recovered state.
    if (status === 'disconnected') setStatus(fromPty(pty.status()));
  };

  return {
    projectName: pty.projectName,
    pid: pty.pid,
    socketUrl,
    status: () => status,
    onStatus(listener) {
      bus.on('status', listener);
      return () => bus.off('status', listener);
    },
    attach,
    stop() {
      if (stopped) return; // idempotent — stopping twice never double-kills.
      stopped = true;
      offPtyData();
      offPtyStatus();
      detach();
      pty.kill();
    },
  };
}
