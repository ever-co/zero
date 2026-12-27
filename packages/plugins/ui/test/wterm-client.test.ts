/**
 * @ever-zero/plugin-ui — REAL tests for the wterm client wiring (console/wterm-client/index.ts).
 *
 * Drives `mountWtermClient` over an in-memory fake WebSocket + terminal: socket bytes → terminal.write
 * for each `toBytes` input shape (Uint8Array / ArrayBuffer / DataView / string / unhandled→dropped),
 * terminal input → socket.send, terminal resize → an `encodeResizeFrame` control frame, and the
 * idempotent dispose(). No DOM, no real socket.
 */

import { describe, expect, it, vi } from "vitest";
import {
  mountWtermClient,
  encodeResizeFrame,
  type WebSocketLike,
  type WTermTerminal,
} from "../src/console/wterm-client/index.js";

function fakeSocket() {
  let onMessage: ((ev: { data: unknown }) => void) | undefined;
  const sent: Array<ArrayBufferView | ArrayBuffer> = [];
  const sock: WebSocketLike & { emit(data: unknown): void; sent: typeof sent; closed: number } = {
    binaryType: "blob",
    sent,
    closed: 0,
    send(d) {
      sent.push(d);
    },
    addEventListener(type: string, cb: (ev: { data: unknown }) => void) {
      if (type === "message") onMessage = cb;
    },
    removeEventListener() {
      onMessage = undefined;
    },
    close() {
      this.closed += 1;
    },
    emit(data: unknown) {
      onMessage?.({ data });
    },
  } as never;
  return sock;
}

function fakeTerminal() {
  const writes: Uint8Array[] = [];
  let inputCb: ((d: Uint8Array) => void) | undefined;
  let resizeCb: ((s: { cols: number; rows: number }) => void) | undefined;
  const term: WTermTerminal & { writes: typeof writes; type(d: Uint8Array): void; resize(c: number, r: number): void; disposed: number } = {
    writes,
    disposed: 0,
    write(d) {
      writes.push(d);
    },
    onInput(cb) {
      inputCb = cb;
      return () => (inputCb = undefined);
    },
    onResize(cb) {
      resizeCb = cb;
      return () => (resizeCb = undefined);
    },
    dispose() {
      this.disposed += 1;
    },
    type(d: Uint8Array) {
      inputCb?.(d);
    },
    resize(cols: number, rows: number) {
      resizeCb?.({ cols, rows });
    },
  } as never;
  return term;
}

describe("encodeResizeFrame", () => {
  it("emits the ever-resize OSC control sequence carrying cols×rows", () => {
    const frame = new TextDecoder().decode(encodeResizeFrame(120, 40));
    expect(frame).toBe("\x1b]ever-resize;120;40\x07");
  });
});

describe("mountWtermClient", () => {
  it("pins binaryType to arraybuffer and writes socket bytes for each toBytes input shape", () => {
    const sock = fakeSocket();
    const term = fakeTerminal();
    mountWtermClient(sock, term);
    expect(sock.binaryType).toBe("arraybuffer");

    sock.emit(new Uint8Array([1, 2])); // Uint8Array arm
    sock.emit(new TextEncoder().encode("xy").buffer); // ArrayBuffer arm
    sock.emit(new DataView(new Uint8Array([9]).buffer)); // ArrayBuffer.isView arm
    sock.emit("hello"); // string arm
    sock.emit({ not: "bytes" }); // unhandled -> dropped (no write, no crash)

    expect(term.writes).toHaveLength(4); // the object was dropped
    expect(Array.from(term.writes[0]!)).toEqual([1, 2]);
    expect(new TextDecoder().decode(term.writes[3]!)).toBe("hello");
  });

  it("forwards terminal input to socket.send and a resize as a control frame", () => {
    const sock = fakeSocket();
    const term = fakeTerminal();
    mountWtermClient(sock, term);
    term.type(new Uint8Array([0x61]));
    expect(sock.sent).toHaveLength(1);
    term.resize(80, 24);
    expect(new TextDecoder().decode(sock.sent[1] as Uint8Array)).toBe("\x1b]ever-resize;80;24\x07");
  });

  it("dispose() detaches listeners, disposes the terminal, closes the socket — and is idempotent", () => {
    const sock = fakeSocket();
    const term = fakeTerminal();
    const client = mountWtermClient(sock, term);
    client.dispose();
    client.dispose(); // second call is a no-op
    expect(term.disposed).toBe(1);
    expect(sock.closed).toBe(1);
  });

  it("tolerates a terminal that does not implement the optional onResize", () => {
    const sock = fakeSocket();
    const term = fakeTerminal();
    // Drop onResize to exercise the `terminal.onResize?.(...)` optional-call arm.
    (term as { onResize?: unknown }).onResize = undefined;
    const dispose = vi.fn();
    expect(() => mountWtermClient(sock, { ...term, dispose } as never).dispose()).not.toThrow();
  });
});
