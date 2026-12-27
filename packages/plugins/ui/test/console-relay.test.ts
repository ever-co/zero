import { describe, expect, it, vi } from 'vitest';

import { createRelay, MAX_HELD_BYTES } from '../src/console/relay.js';
import type { RelaySocket } from '../src/console/relay.js';
import { mountWtermClient } from '../src/console/wterm-client/index.js';
import type { WebSocketLike, WTermTerminal } from '../src/console/wterm-client/index.js';
import type { PtyHandle, PtyStatus } from '../src/console/pty.js';

// A controllable fake PTY: drive status + data changes from the test, capture writes/kill.
class FakePty implements PtyHandle {
  readonly projectName = 'demo';
  readonly pid = 99;
  #status: PtyStatus;
  #dataListeners = new Set<(c: Uint8Array) => void>();
  #statusListeners = new Set<(s: PtyStatus) => void>();
  readonly writes: Uint8Array[] = [];
  kill = vi.fn();

  constructor(initial: PtyStatus = 'live') {
    this.#status = initial;
  }
  status(): PtyStatus {
    return this.#status;
  }
  emitData(chunk: Uint8Array) {
    for (const l of this.#dataListeners) l(chunk);
  }
  emitStatus(s: PtyStatus) {
    this.#status = s;
    for (const l of this.#statusListeners) l(s);
  }
  write(data: Uint8Array | string): void {
    this.writes.push(typeof data === 'string' ? new TextEncoder().encode(data) : data);
  }
  onData(l: (c: Uint8Array) => void): () => void {
    this.#dataListeners.add(l);
    return () => this.#dataListeners.delete(l);
  }
  onStatus(l: (s: PtyStatus) => void): () => void {
    this.#statusListeners.add(l);
    return () => this.#statusListeners.delete(l);
  }
  resize(): void {}
}

/** A fake browser socket the relay attaches to. */
function fakeSocket() {
  let msgCb: ((d: Uint8Array) => void) | undefined;
  let closeCb: (() => void) | undefined;
  const sent: Uint8Array[] = [];
  const socket: RelaySocket = {
    send: (d) => sent.push(d),
    onMessage: (l) => {
      msgCb = l;
      return () => {
        msgCb = undefined;
      };
    },
    onClose: (l) => {
      closeCb = l;
      return () => {
        closeCb = undefined;
      };
    },
    close: vi.fn(),
  };
  return {
    socket,
    sent,
    deliver: (d: Uint8Array) => msgCb?.(d),
    drop: () => closeCb?.(),
  };
}

describe('createRelay — PTY ↔ socket byte relay + trustworthy status (Edge Case: never frozen)', () => {
  it('pumps PTY output to the attached socket and socket input to the PTY', () => {
    const pty = new FakePty('live');
    const relay = createRelay(pty, 'ws://127.0.0.1:7017/console/demo');
    const sock = fakeSocket();
    relay.attach(sock.socket);

    pty.emitData(new Uint8Array([1, 2, 3]));
    expect(sock.sent).toHaveLength(1);
    expect(Array.from(sock.sent[0]!)).toEqual([1, 2, 3]);

    sock.deliver(new Uint8Array([9]));
    expect(Array.from(pty.writes[0]!)).toEqual([9]);

    expect(relay.projectName).toBe('demo');
    expect(relay.pid).toBe(99);
    expect(relay.socketUrl).toContain('ws://');
  });

  it('holds output printed before any socket attaches and flushes it, in order, to the first one', () => {
    const pty = new FakePty('live');
    const relay = createRelay(pty, 'ws://x');
    pty.emitData(new Uint8Array([1]));
    pty.emitData(new Uint8Array([2]));
    const sock = fakeSocket();
    relay.attach(sock.socket);
    pty.emitData(new Uint8Array([3]));
    expect(sock.sent.map((c) => Array.from(c))).toEqual([[1], [2], [3]]);

    // Held once: a reconnect gets only what printed while it was away.
    sock.drop();
    pty.emitData(new Uint8Array([4]));
    const again = fakeSocket();
    relay.attach(again.socket);
    expect(again.sent.map((c) => Array.from(c))).toEqual([[4]]);
  });

  it('keeps only the newest MAX_HELD_BYTES of output while detached', () => {
    const pty = new FakePty('live');
    const relay = createRelay(pty, 'ws://x');
    const chunk = 64 * 1024;
    for (let i = 0; i < 6; i++) pty.emitData(new Uint8Array(chunk).fill(i));
    const sock = fakeSocket();
    relay.attach(sock.socket);
    expect(sock.sent.reduce((n, c) => n + c.byteLength, 0)).toBeLessThanOrEqual(MAX_HELD_BYTES);
    expect(sock.sent.map((c) => c[0])).toEqual([2, 3, 4, 5]);
  });

  it('reflects a PTY exit in status and notifies subscribers', () => {
    const pty = new FakePty('live');
    const relay = createRelay(pty, 'ws://x');
    const seen: string[] = [];
    relay.onStatus((s) => seen.push(s));

    expect(relay.status()).toBe('live');
    pty.emitStatus('exited');
    expect(relay.status()).toBe('exited');
    expect(seen).toContain('exited');
  });

  it('marks the session disconnected when the browser drops, without freezing the live PTY', () => {
    const pty = new FakePty('live');
    const relay = createRelay(pty, 'ws://x');
    const sock = fakeSocket();
    relay.attach(sock.socket);

    sock.drop();
    expect(relay.status()).toBe('disconnected');

    // Re-attaching a still-live PTY recovers the live status (resume streaming) — not frozen.
    const sock2 = fakeSocket();
    relay.attach(sock2.socket);
    expect(relay.status()).toBe('live');
  });

  it('keeps a terminal state sticky: a later disconnect never overwrites exited/crashed', () => {
    const pty = new FakePty('live');
    const relay = createRelay(pty, 'ws://x');
    const sock = fakeSocket();
    relay.attach(sock.socket);

    pty.emitStatus('crashed');
    sock.drop(); // browser drops AFTER the crash
    expect(relay.status()).toBe('crashed'); // stays crashed, not downgraded to disconnected
  });

  it('stop() detaches listeners and kills the PTY', () => {
    const pty = new FakePty('live');
    const relay = createRelay(pty, 'ws://x');
    relay.attach(fakeSocket().socket);
    relay.stop();
    expect(pty.kill).toHaveBeenCalledOnce();
  });
});

describe('mountWtermClient — browser wiring (DOM terminal, never an iframe)', () => {
  function fakeWebSocket(): { ws: WebSocketLike; sent: Array<ArrayBufferView | ArrayBuffer>; fire: (data: unknown) => void } {
    let onMsg: ((ev: { data: unknown }) => void) | undefined;
    const sent: Array<ArrayBufferView | ArrayBuffer> = [];
    const ws: WebSocketLike = {
      binaryType: '',
      send: (d) => sent.push(d),
      addEventListener: ((type: string, cb: unknown) => {
        if (type === 'message') onMsg = cb as (ev: { data: unknown }) => void;
      }) as WebSocketLike['addEventListener'],
      removeEventListener: () => {},
      close: vi.fn(),
    };
    return { ws, sent, fire: (data) => onMsg?.({ data }) };
  }

  function fakeTerminal(): { term: WTermTerminal; written: Uint8Array[]; type: (d: Uint8Array) => void } {
    let inputCb: ((d: Uint8Array) => void) | undefined;
    const written: Uint8Array[] = [];
    const term: WTermTerminal = {
      write: (d) => written.push(d),
      onInput: (l) => {
        inputCb = l;
        return () => {
          inputCb = undefined;
        };
      },
      dispose: vi.fn(),
    };
    return { term, written, type: (d) => inputCb?.(d) };
  }

  it('sets arraybuffer mode, decodes socket bytes to the terminal, and forwards input', () => {
    const { ws, sent, fire } = fakeWebSocket();
    const { term, written, type } = fakeTerminal();
    const client = mountWtermClient(ws, term);

    expect(ws.binaryType).toBe('arraybuffer');

    // ArrayBuffer + string payloads both coerce to bytes the terminal renders.
    fire(new Uint8Array([65, 66]).buffer);
    expect(Array.from(written[0]!)).toEqual([65, 66]);
    fire('hi'); // string → UTF-8 bytes
    expect(Array.from(written[1]!)).toEqual([104, 105]);

    // Terminal input is forwarded onto the socket.
    type(new Uint8Array([7]));
    expect(sent.length).toBeGreaterThanOrEqual(1);

    client.dispose();
    expect(ws.close).toHaveBeenCalledOnce();
    expect(term.dispose).toHaveBeenCalledOnce();
  });
});
