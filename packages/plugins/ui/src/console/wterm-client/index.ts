/**
 * Browser-side wterm wiring: connect to the relay socket and pump bytes into a DOM web terminal
 * with real selection / copy / find (§67, refs #6). NO `<iframe>` — wterm is a DOM terminal, not an
 * isolation frame (Constitution Principle 6).
 *
 * This module is the small CLIENT contract: it depends only on a structural `WTermTerminal` port
 * and a structural `WebSocketLike`, so it typechecks in this Node-targeted package without pulling
 * in the DOM lib or pinning wterm's exact constructor. The real `wterm` terminal is injected by the
 * browser bundle.
 *
 * The real adapter now lives in `../../client/wterm-terminal.ts`: `createWtermTerminal(container)`
 * constructs an `@wterm/dom` `WTerm` and adapts it to {@link WTermTerminal}. It is browser-only (the
 * client bundle), so this Node-targeted contract module stays free of the DOM/wterm dependency; the
 * browser entry wires the two together via {@link mountWtermClient}. (Closes the former M2 TODO.)
 */

/** The wterm terminal surface the client needs — write output, read input, resize. */
export interface WTermTerminal {
  /** Render output bytes from the relay. */
  write(data: Uint8Array): void;
  /** Notified when the user types; the client forwards these bytes to the relay. */
  onInput(listener: (data: Uint8Array) => void): () => void;
  /** Notified on a terminal resize; the client forwards cols×rows control to the relay. */
  onResize?(listener: (size: { cols: number; rows: number }) => void): () => void;
  dispose(): void;
}

/** The minimal browser-WebSocket surface (structural, so no DOM lib dependency here). */
export interface WebSocketLike {
  binaryType: string;
  send(data: ArrayBufferView | ArrayBuffer): void;
  addEventListener(type: 'message', cb: (ev: { data: unknown }) => void): void;
  addEventListener(type: 'open' | 'close' | 'error', cb: () => void): void;
  removeEventListener(type: string, cb: (...args: unknown[]) => void): void;
  close(): void;
}

/**
 * Coerce an incoming socket message payload to bytes synchronously (ArrayBuffer / any typed-array
 * view / string). With `binaryType = 'arraybuffer'` the socket delivers an `ArrayBuffer`, so a Blob
 * is not expected on this path; a Blob (or any other value) returns `undefined` rather than throwing,
 * and the message is dropped instead of crashing the terminal.
 */
function toBytes(data: unknown): Uint8Array | undefined {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (typeof data === 'string') return new TextEncoder().encode(data);
  return undefined;
}

/**
 * Build the resize control frame the relay/PTY understands: an OSC sequence carrying cols×rows.
 * Encoding is the relay's contract — kept here as the single source so client + relay never drift.
 */
export function encodeResizeFrame(cols: number, rows: number): Uint8Array {
  return new TextEncoder().encode(`\x1b]ever-resize;${cols};${rows}\x07`);
}

/** A mounted client; call `dispose()` to detach listeners and close the socket. */
export interface WTermClient {
  dispose(): void;
}

/**
 * Wire a wterm terminal to a relay socket: socket bytes → `terminal.write`, terminal input →
 * `socket.send`. Pure wiring; no markup is generated (it is a byte stream). The byte stream is the
 * agent's own TTY, outside the projection grammar (Principle 3 boundary).
 */
export function mountWtermClient(socket: WebSocketLike, terminal: WTermTerminal): WTermClient {
  socket.binaryType = 'arraybuffer';

  const onMessage = (ev: { data: unknown }): void => {
    const bytes = toBytes(ev.data);
    if (bytes) terminal.write(bytes);
  };
  socket.addEventListener('message', onMessage);

  const offInput = terminal.onInput((data) => socket.send(data));
  const offResize = terminal.onResize?.(({ cols, rows }) => {
    // Forward a tiny control frame the relay/PTY understands (see encodeResizeFrame).
    socket.send(encodeResizeFrame(cols, rows));
  });

  let disposed = false;
  return {
    dispose() {
      // Idempotent: a double dispose() (e.g. on unmount + socket-close) must not double-close.
      if (disposed) return;
      disposed = true;
      socket.removeEventListener('message', onMessage as (...a: unknown[]) => void);
      offInput();
      offResize?.();
      terminal.dispose();
      socket.close();
    },
  };
}
