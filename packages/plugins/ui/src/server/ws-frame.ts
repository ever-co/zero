/**
 * A minimal, dependency-free RFC 6455 server endpoint for the wterm PTY relay (019 FR-003/FR-008).
 *
 * The plugin already isolates heavy deps behind ports; rather than pin `ws`, the dashboard's WS
 * upgrade is served by this tiny server-side codec over the raw `node:http` `upgrade` socket. It
 * implements exactly what the relay needs: the handshake accept-key, BINARY frame encode (server →
 * browser, never masked) + decode (browser → server, always masked), ping/pong, and close. A
 * Nitro/`ws` binding can replace it via the same {@link ServerBinding} seam.
 *
 * Scope (deliberately small): single-frame text/binary + continuation reassembly, control frames
 * (ping/pong/close). It is NOT a general WebSocket library — it backs the local, token-gated console
 * relay only.
 */
import { createHash } from 'node:crypto';
import type { Duplex } from 'node:stream';

import type { RelaySocket } from '../console/relay.js';

/** The RFC 6455 GUID concatenated with the client key to compute `Sec-WebSocket-Accept`. */
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/** Compute the `Sec-WebSocket-Accept` value for a client's `Sec-WebSocket-Key` (RFC 6455 §4.2.2). */
export function computeAcceptKey(secWebSocketKey: string): string {
  return createHash('sha1').update(secWebSocketKey + WS_GUID).digest('base64');
}

/** WebSocket opcodes used by the relay (RFC 6455 §5.2). */
export const OPCODE = {
  continuation: 0x0,
  text: 0x1,
  binary: 0x2,
  close: 0x8,
  ping: 0x9,
  pong: 0xa,
} as const;

/**
 * Encode a server→client frame (FIN set, NOT masked — a server MUST NOT mask, RFC 6455 §5.1).
 * `opcode` defaults to binary (the relay pumps raw bytes).
 */
export function encodeFrame(payload: Uint8Array, opcode: number = OPCODE.binary): Buffer {
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[1] = len;
  } else if (len < 0x10000) {
    header = Buffer.alloc(4);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[1] = 127;
    // 64-bit length; the high 32 bits are zero for any realistic console frame.
    header.writeUInt32BE(0, 2);
    header.writeUInt32BE(len, 6);
  }
  header[0] = 0x80 | (opcode & 0x0f); // FIN + opcode
  return Buffer.concat([header, Buffer.from(payload)]);
}

/** A decoded inbound frame (already unmasked). */
export interface DecodedFrame {
  readonly fin: boolean;
  readonly opcode: number;
  readonly payload: Buffer;
  /** Total bytes consumed from the buffer (header + masked payload). */
  readonly consumed: number;
}

/**
 * Try to decode ONE frame from the front of `buf`. Returns `undefined` when the buffer does not yet
 * hold a complete frame (the caller keeps buffering). A client frame MUST be masked (RFC 6455 §5.1);
 * an unmasked client frame is a protocol error (the caller closes).
 */
export function decodeFrame(buf: Buffer): DecodedFrame | undefined {
  if (buf.length < 2) return undefined;
  const fin = (buf[0]! & 0x80) !== 0;
  const opcode = buf[0]! & 0x0f;
  const masked = (buf[1]! & 0x80) !== 0;
  let len = buf[1]! & 0x7f;
  let offset = 2;

  if (len === 126) {
    if (buf.length < offset + 2) return undefined;
    len = buf.readUInt16BE(offset);
    offset += 2;
  } else if (len === 127) {
    if (buf.length < offset + 8) return undefined;
    // Ignore the high 32 bits (console frames never approach 4 GiB).
    len = buf.readUInt32BE(offset + 4);
    offset += 8;
  }

  if (!masked) {
    // A client frame must be masked; signal the protocol violation to the caller via a thrown error.
    throw new WsProtocolError('client frame is not masked (RFC 6455 §5.1)');
  }
  if (buf.length < offset + 4 + len) return undefined; // need the mask key + full payload
  const mask = buf.subarray(offset, offset + 4);
  offset += 4;
  const payload = Buffer.alloc(len);
  for (let i = 0; i < len; i++) payload[i] = buf[offset + i]! ^ mask[i & 3]!;
  return { fin, opcode, payload, consumed: offset + len };
}

/** A WebSocket protocol violation (e.g. an unmasked client frame) — the caller closes the socket. */
export class WsProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WsProtocolError';
  }
}

/** Build the 101 Switching Protocols handshake response bytes for a client key. */
export function handshakeResponse(secWebSocketKey: string): string {
  const accept = computeAcceptKey(secWebSocketKey);
  return (
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n` +
    '\r\n'
  );
}

/**
 * Adapt a raw upgraded `node:http` socket (a {@link Duplex}) to the relay's {@link RelaySocket}: the
 * handshake has already been written by the caller; this wires frame decode → `onMessage`, encodes
 * `send()` as binary frames, answers ping with pong, and surfaces close. Continuation frames are
 * reassembled; control frames never reach the relay.
 */
export function attachServerSocket(raw: Duplex): RelaySocket {
  const messageListeners = new Set<(data: Uint8Array) => void>();
  const closeListeners = new Set<() => void>();
  // Use the wide Buffer type so a later Buffer.concat (Buffer<ArrayBufferLike>) assigns cleanly under
  // @types/node v24's narrowed Buffer<ArrayBuffer> default.
  let buffer: Buffer = Buffer.alloc(0);
  // Reassembly state for a fragmented data message.
  let fragmentOpcode: number | undefined;
  let fragments: Buffer[] = [];
  let closed = false;

  const emitClose = (): void => {
    if (closed) return;
    closed = true;
    for (const l of [...closeListeners]) l();
  };

  const close = (): void => {
    if (!raw.destroyed) {
      try {
        raw.write(encodeFrame(Buffer.alloc(0), OPCODE.close));
      } catch {
        // The peer may already be gone; closing the transport below is what matters.
      }
      raw.end();
    }
    emitClose();
  };

  const deliver = (data: Buffer): void => {
    for (const l of [...messageListeners]) l(new Uint8Array(data));
  };

  raw.on('data', (chunk: Buffer) => {
    buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk]);
    // Drain every complete frame currently in the buffer.
    for (;;) {
      let frame: DecodedFrame | undefined;
      try {
        frame = decodeFrame(buffer);
      } catch {
        // A protocol violation (unmasked client frame) — close per RFC 6455.
        close();
        return;
      }
      if (!frame) return; // wait for more bytes
      buffer = buffer.subarray(frame.consumed);

      if (frame.opcode === OPCODE.close) {
        close();
        return;
      }
      if (frame.opcode === OPCODE.ping) {
        if (!raw.destroyed) raw.write(encodeFrame(frame.payload, OPCODE.pong));
        continue;
      }
      if (frame.opcode === OPCODE.pong) continue; // unsolicited pong — ignore

      // Data frames (text/binary), with continuation reassembly.
      if (frame.opcode === OPCODE.text || frame.opcode === OPCODE.binary) {
        if (frame.fin) {
          deliver(frame.payload);
        } else {
          fragmentOpcode = frame.opcode;
          fragments = [frame.payload];
        }
      } else if (frame.opcode === OPCODE.continuation && fragmentOpcode !== undefined) {
        fragments.push(frame.payload);
        if (frame.fin) {
          deliver(Buffer.concat(fragments));
          fragmentOpcode = undefined;
          fragments = [];
        }
      }
    }
  });

  raw.on('close', emitClose);
  raw.on('error', () => emitClose());

  return {
    send(data: Uint8Array): void {
      if (raw.destroyed) return;
      raw.write(encodeFrame(data, OPCODE.binary));
    },
    onMessage(listener: (data: Uint8Array) => void): () => void {
      messageListeners.add(listener);
      return () => messageListeners.delete(listener);
    },
    onClose(listener: () => void): () => void {
      closeListeners.add(listener);
      return () => closeListeners.delete(listener);
    },
    close,
  };
}
