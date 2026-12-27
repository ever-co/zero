/**
 * @ever-zero/plugin-ui — REAL tests for the dependency-free RFC 6455 server codec (server/ws-frame.ts).
 *
 * Drives the actual encode/decode over real Buffers + a real in-memory `Duplex`-shaped socket (an
 * EventEmitter that records writes), exercising: the accept-key + handshake, the three frame-length
 * encodings (7-bit / 16-bit / 64-bit), masked client-frame decode + the unmasked protocol error,
 * partial-buffer "need more bytes" returns, ping→pong, close, and continuation reassembly through
 * `attachServerSocket`. No `ws` dependency, no socket — fully in-process.
 */

import { describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import {
  computeAcceptKey,
  handshakeResponse,
  encodeFrame,
  decodeFrame,
  attachServerSocket,
  WsProtocolError,
  OPCODE,
} from "../src/server/ws-frame.js";

/** Mask a payload the way a browser client would (RFC 6455 §5.3) and build a full client frame. */
function clientFrame(payload: Uint8Array, opcode: number, fin = true): Buffer {
  const len = payload.length;
  const mask = Buffer.from([0x12, 0x34, 0x56, 0x78]);
  let header: Buffer;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[1] = 0x80 | len;
  } else if (len < 0x10000) {
    header = Buffer.alloc(4);
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[1] = 0x80 | 127;
    header.writeUInt32BE(0, 2);
    header.writeUInt32BE(len, 6);
  }
  header[0] = (fin ? 0x80 : 0) | (opcode & 0x0f);
  const masked = Buffer.alloc(len);
  for (let i = 0; i < len; i++) masked[i] = payload[i]! ^ mask[i & 3]!;
  return Buffer.concat([header, mask, masked]);
}

/** A minimal Duplex-shaped fake: an EventEmitter recording writes; `destroyed`/`end` controllable. */
class FakeSocket extends EventEmitter {
  destroyed = false;
  writes: Buffer[] = [];
  ended = 0;
  write(b: Buffer): boolean {
    this.writes.push(Buffer.from(b));
    return true;
  }
  end(): void {
    this.ended += 1;
  }
}

describe("computeAcceptKey + handshakeResponse (RFC 6455 §4.2.2)", () => {
  it("computes the canonical accept key for the spec example", () => {
    // The RFC 6455 example: key "dGhlIHNhbXBsZSBub25jZQ==" -> "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=".
    expect(computeAcceptKey("dGhlIHNhbXBsZSBub25jZQ==")).toBe("s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");
  });

  it("builds the 101 Switching Protocols response embedding the accept key", () => {
    const res = handshakeResponse("dGhlIHNhbXBsZSBub25jZQ==");
    expect(res).toContain("HTTP/1.1 101 Switching Protocols");
    expect(res).toContain("Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");
    expect(res.endsWith("\r\n\r\n")).toBe(true);
  });
});

describe("encodeFrame — the three length encodings", () => {
  it("encodes a short (<126) binary frame: FIN+opcode + 7-bit length", () => {
    const f = encodeFrame(new Uint8Array([1, 2, 3]));
    expect(f[0]).toBe(0x80 | OPCODE.binary);
    expect(f[1]).toBe(3);
    expect(f.length).toBe(2 + 3);
  });

  it("encodes a 16-bit length frame (126..65535) with an explicit opcode", () => {
    const payload = new Uint8Array(200);
    const f = encodeFrame(payload, OPCODE.text);
    expect(f[0]).toBe(0x80 | OPCODE.text);
    expect(f[1]).toBe(126);
    expect(f.readUInt16BE(2)).toBe(200);
  });

  it("encodes a 64-bit length frame (>=65536)", () => {
    const payload = new Uint8Array(0x10000);
    const f = encodeFrame(payload);
    expect(f[1]).toBe(127);
    expect(f.readUInt32BE(2)).toBe(0); // high 32 bits zero
    expect(f.readUInt32BE(6)).toBe(0x10000);
  });
});

describe("decodeFrame — masked client frames + edge cases", () => {
  it("returns undefined for a buffer too short for even the 2-byte header", () => {
    expect(decodeFrame(Buffer.from([0x81]))).toBeUndefined();
  });

  it("decodes (unmasks) a short masked client text frame", () => {
    const frame = clientFrame(new TextEncoder().encode("hi"), OPCODE.text);
    const decoded = decodeFrame(frame)!;
    expect(decoded.fin).toBe(true);
    expect(decoded.opcode).toBe(OPCODE.text);
    expect(decoded.payload.toString("utf8")).toBe("hi");
    expect(decoded.consumed).toBe(frame.length);
  });

  it("decodes a 16-bit-length masked frame + returns undefined while incomplete", () => {
    const payload = new Uint8Array(300).fill(7);
    const frame = clientFrame(payload, OPCODE.binary);
    expect(decodeFrame(frame.subarray(0, 3))).toBeUndefined(); // header says 126 but len bytes missing
    const decoded = decodeFrame(frame)!;
    expect(decoded.payload.length).toBe(300);
    expect(decoded.payload.every((b) => b === 7)).toBe(true);
  });

  it("decodes a 64-bit-length masked frame + returns undefined while the 8 len bytes are missing", () => {
    const payload = new Uint8Array(0x10000).fill(9);
    const frame = clientFrame(payload, OPCODE.binary);
    expect(decodeFrame(frame.subarray(0, 5))).toBeUndefined();
    const decoded = decodeFrame(frame)!;
    expect(decoded.payload.length).toBe(0x10000);
  });

  it("returns undefined when the mask key + payload are not fully buffered yet", () => {
    const frame = clientFrame(new Uint8Array([1, 2, 3, 4, 5]), OPCODE.binary);
    expect(decodeFrame(frame.subarray(0, 4))).toBeUndefined(); // header read, payload+mask short
  });

  it("THROWS WsProtocolError for an UNMASKED client frame (RFC 6455 §5.1)", () => {
    const unmasked = encodeFrame(new Uint8Array([1, 2]), OPCODE.binary); // server-style (unmasked)
    expect(() => decodeFrame(unmasked)).toThrow(WsProtocolError);
  });
});

describe("attachServerSocket — the full inbound pump", () => {
  it("delivers a single masked data message + send() encodes an unmasked binary frame", () => {
    const raw = new FakeSocket();
    const socket = attachServerSocket(raw as never);
    const got: Uint8Array[] = [];
    socket.onMessage((d) => got.push(d));

    raw.emit("data", clientFrame(new TextEncoder().encode("hello"), OPCODE.binary));
    expect(new TextDecoder().decode(got[0])).toBe("hello");

    socket.send(new Uint8Array([0xaa]));
    const sent = decodeServerFrame(raw.writes.at(-1)!);
    expect(sent.opcode).toBe(OPCODE.binary);
    expect(Array.from(sent.payload)).toEqual([0xaa]);
  });

  it("answers a ping with a pong carrying the same payload", () => {
    const raw = new FakeSocket();
    attachServerSocket(raw as never);
    raw.emit("data", clientFrame(new Uint8Array([1, 2, 3]), OPCODE.ping));
    const pong = decodeServerFrame(raw.writes.at(-1)!);
    expect(pong.opcode).toBe(OPCODE.pong);
    expect(Array.from(pong.payload)).toEqual([1, 2, 3]);
  });

  it("ignores an unsolicited pong (no delivery, no crash)", () => {
    const raw = new FakeSocket();
    const socket = attachServerSocket(raw as never);
    const got: Uint8Array[] = [];
    socket.onMessage((d) => got.push(d));
    raw.emit("data", clientFrame(new Uint8Array([0]), OPCODE.pong));
    expect(got).toHaveLength(0);
  });

  it("reassembles a fragmented data message (text → continuation → fin)", () => {
    const raw = new FakeSocket();
    const socket = attachServerSocket(raw as never);
    const got: Uint8Array[] = [];
    socket.onMessage((d) => got.push(d));
    raw.emit("data", clientFrame(new TextEncoder().encode("ab"), OPCODE.text, false));
    raw.emit("data", clientFrame(new TextEncoder().encode("cd"), OPCODE.continuation, true));
    expect(new TextDecoder().decode(got[0])).toBe("abcd");
  });

  it("a close frame from the client closes the transport + fires onClose", () => {
    const raw = new FakeSocket();
    const socket = attachServerSocket(raw as never);
    const onClose = vi.fn();
    socket.onClose(onClose);
    raw.emit("data", clientFrame(new Uint8Array(0), OPCODE.close));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(raw.ended).toBe(1);
  });

  it("an UNMASKED client frame triggers a protocol close", () => {
    const raw = new FakeSocket();
    const socket = attachServerSocket(raw as never);
    const onClose = vi.fn();
    socket.onClose(onClose);
    raw.emit("data", encodeFrame(new Uint8Array([1, 2]), OPCODE.binary)); // unmasked -> violation
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("buffers a partial frame across two data chunks before delivering", () => {
    const raw = new FakeSocket();
    const socket = attachServerSocket(raw as never);
    const got: Uint8Array[] = [];
    socket.onMessage((d) => got.push(d));
    const frame = clientFrame(new TextEncoder().encode("split"), OPCODE.binary);
    raw.emit("data", frame.subarray(0, 3));
    expect(got).toHaveLength(0); // incomplete -> nothing yet
    raw.emit("data", frame.subarray(3));
    expect(new TextDecoder().decode(got[0])).toBe("split");
  });

  it("send() and close() are no-ops once the raw socket is destroyed", () => {
    const raw = new FakeSocket();
    raw.destroyed = true;
    const socket = attachServerSocket(raw as never);
    socket.send(new Uint8Array([1]));
    expect(raw.writes).toHaveLength(0); // destroyed -> no write
    socket.close(); // destroyed -> no close-frame write, still fires onClose
  });

  it("onClose fires once on a raw 'close' event and once on 'error' (idempotent)", () => {
    const raw = new FakeSocket();
    const socket = attachServerSocket(raw as never);
    const onClose = vi.fn();
    socket.onClose(onClose);
    raw.emit("close");
    raw.emit("error", new Error("boom"));
    expect(onClose).toHaveBeenCalledTimes(1); // emitClose is idempotent
  });

  it("onMessage + onClose unsubscribers remove the listener", () => {
    const raw = new FakeSocket();
    const socket = attachServerSocket(raw as never);
    const msg = vi.fn();
    const off = socket.onMessage(msg);
    off();
    raw.emit("data", clientFrame(new Uint8Array([1]), OPCODE.binary));
    expect(msg).not.toHaveBeenCalled();
  });

  it("close() swallows a throwing write (peer already gone) and still ends + fires onClose", () => {
    const raw = new FakeSocket();
    // The peer vanished: writing the close frame throws (EPIPE-like). The codec swallows it, still
    // ends the transport, and still fires onClose (ws-frame.ts the close()-write catch arm).
    raw.write = () => {
      throw new Error("EPIPE");
    };
    const socket = attachServerSocket(raw as never);
    const onClose = vi.fn();
    socket.onClose(onClose);
    expect(() => socket.close()).not.toThrow();
    expect(raw.ended).toBe(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

/** Decode a SERVER-emitted (unmasked) frame for assertions. */
function decodeServerFrame(buf: Buffer): { opcode: number; payload: Buffer } {
  const opcode = buf[0]! & 0x0f;
  let len = buf[1]! & 0x7f;
  let offset = 2;
  if (len === 126) {
    len = buf.readUInt16BE(2);
    offset = 4;
  } else if (len === 127) {
    len = buf.readUInt32BE(6);
    offset = 10;
  }
  return { opcode, payload: buf.subarray(offset, offset + len) };
}
