/** @vitest-environment jsdom */
/**
 * CLI single-project BROWSER e2e — Phase 7.1 of the UI multi-target plan.
 *
 * Proves the WHOLE user story for `0 ui --project <repo>`, end to end, in a real DOM, with NO mocks
 * on the load-bearing legs:
 *
 *   1. Boot the REAL `serve()` single-project server (default `node:http` binding, real token,
 *      real RFC-6455 console relay) over a bare data repo with a deterministic FAKE PTY that emits a
 *      fixed banner — the only fake, and only because a real shell would be non-deterministic.
 *   2. `fetch()` the REAL served `/?t=<token>` HTML from the running server and load it into jsdom —
 *      so the document under test is exactly the bytes a browser receives (inert markup + the
 *      embedded `#__ever_view` IR + the client asset tags), not a hand-built fixture.
 *   3. Run the REAL `hydrate()` (the shipped client entry) — which mounts the REAL Solid
 *      `DashboardView` into `<main>` and opens the console relay socket.
 *   4. The console socket is a REAL client WebSocket implemented over `node:net` against the running
 *      server (jsdom has no WebSocket): a genuine HTTP upgrade handshake + RFC-6455 frame decode, so
 *      the live-console leg is a real socket round-trip, not a stub. `@wterm/dom` is faked to a
 *      DOM terminal that records writes (no WASM, no canvas) — the terminal RENDERER is the only
 *      browser-native dependency that cannot run in jsdom.
 *
 * Assertions (the Definition of Done for the CLI app): the page HYDRATES into a live Solid app
 * showing the project name + data-repo card + status badge; the `[data-console]` slot becomes a LIVE
 * terminal that receives the fake PTY's bytes over the real socket; ZERO `<iframe>` anywhere
 * (Constitution Principle 6); and NO `console.error` is emitted during hydration.
 *
 * Creds-free: no model key, no network, no GitHub, no Clerk. The PTY is faked; everything else
 * (server, token, HTTP, WebSocket handshake + framing, Solid render) is the real shipped code.
 */
import { connect, type Socket } from 'node:net';
import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { computeAcceptKey, OPCODE } from '../src/server/ws-frame.js';
import { runUiCommand } from '../src/command/ui-command.js';
import type { UiCommandResult } from '../src/command/ui-command.js';
import type { EverAuthAdapter } from '../src/auth/contract.js';
import type { PtyHandle, PtySpawner, PtyStatus } from '../src/console/pty.js';

// --- Fake @wterm/dom: a DOM terminal that records writes (no WASM/canvas/network). Same shape the
// shipped `createWtermTerminal` adapts. The terminal RENDERER is the one browser-native dependency
// jsdom can't run; every other leg below is real.
vi.mock('@wterm/dom', () => {
  class FakeWTerm {
    static instances: FakeWTerm[] = [];
    element: HTMLElement;
    onData: ((data: string) => void) | null = null;
    onResize: ((cols: number, rows: number) => void) | null = null;
    writes: string[] = [];
    write = vi.fn((data: string) => {
      this.writes.push(data);
    });
    resize = vi.fn();
    focus = vi.fn();
    destroy = vi.fn();
    init = vi.fn(async () => this);
    constructor(element: HTMLElement, options?: { onData?: (d: string) => void }) {
      this.element = element;
      this.onData = options?.onData ?? null;
      FakeWTerm.instances.push(this);
    }
  }
  return { WTerm: FakeWTerm };
});

import { WTerm } from '@wterm/dom';
import { hydrate } from '../src/client/entry.js';

const fakeWterm = WTerm as unknown as {
  instances: Array<{ writes: string[]; write: ReturnType<typeof vi.fn> }>;
};

/**
 * A fake PTY that re-emits a fixed banner on a short interval so a socket which attaches LATE (the
 * real client WS connects asynchronously, after the relay subscribes to `onData`) still receives the
 * bytes. The relay forwards PTY data only to the CURRENTLY-attached socket, so a one-shot banner can
 * race the async upgrade; a periodic emit makes the live-console proof deterministic.
 */
const BANNER = 'CLI-CONSOLE-LIVE\r\n';
class FakePty implements PtyHandle {
  readonly projectName: string;
  readonly pid = 99;
  #listeners = new Set<(c: Uint8Array) => void>();
  #timer: ReturnType<typeof setInterval>;
  kill = vi.fn();
  constructor(projectName: string) {
    this.projectName = projectName;
    this.#timer = setInterval(() => {
      for (const l of this.#listeners) l(new TextEncoder().encode(BANNER));
    }, 25);
    if (typeof this.#timer.unref === 'function') this.#timer.unref();
    this.kill = vi.fn(() => clearInterval(this.#timer));
  }
  status(): PtyStatus {
    return 'live';
  }
  write(): void {}
  onData(l: (c: Uint8Array) => void): () => void {
    this.#listeners.add(l);
    return () => this.#listeners.delete(l);
  }
  onStatus(): () => void {
    return () => {};
  }
  resize(): void {}
}
const fakeSpawner: PtySpawner = { spawn: (o) => new FakePty(o.projectName) };

const anon: EverAuthAdapter = {
  async getCurrentUser() {
    return null;
  },
  async getGitHubToken() {
    return null as unknown as string;
  },
};

/**
 * A REAL client WebSocket over `node:net` for jsdom (which has no WebSocket). It performs the actual
 * RFC-6455 upgrade handshake against the running server, sends MASKED client frames (`send`), and
 * decodes the server's UNMASKED frames into `message` events — exactly the browser contract the
 * shipped `mountWtermClient` consumes. Reuses the package's own `ws-frame` codec so client and server
 * never drift.
 */
function installRealWebSocket(): void {
  type Listener = (ev: { data?: unknown }) => void;
  class NodeWebSocket {
    static OPEN = 1;
    static CONNECTING = 0;
    static CLOSED = 3;
    url: string;
    binaryType = '';
    readyState = 0;
    #sock: Socket;
    #key = randomBytes(16).toString('base64');
    #handshook = false;
    #buf = Buffer.alloc(0);
    #listeners: Record<string, Listener[]> = {};
    constructor(url: string) {
      this.url = url;
      const u = new URL(url);
      this.#sock = connect(Number(u.port), u.hostname, () => {
        this.#sock.write(
          `GET ${u.pathname}${u.search} HTTP/1.1\r\nHost: ${u.host}\r\n` +
            `Upgrade: websocket\r\nConnection: Upgrade\r\n` +
            `Sec-WebSocket-Key: ${this.#key}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
        );
      });
      this.#sock.on('data', (d: Buffer) => this.#onData(d));
      this.#sock.on('close', () => {
        this.readyState = NodeWebSocket.CLOSED;
        this.#emit('close');
      });
      this.#sock.on('error', () => this.#emit('error'));
    }
    #onData(chunk: Buffer): void {
      this.#buf = Buffer.concat([this.#buf, chunk]);
      if (!this.#handshook) {
        const sep = this.#buf.indexOf('\r\n\r\n');
        if (sep < 0) return;
        const head = this.#buf.subarray(0, sep).toString('latin1');
        const accept = /sec-websocket-accept:\s*(\S+)/i.exec(head)?.[1];
        if (!head.startsWith('HTTP/1.1 101') || accept !== computeAcceptKey(this.#key)) {
          this.#sock.destroy();
          this.#emit('error');
          return;
        }
        this.#handshook = true;
        this.readyState = NodeWebSocket.OPEN;
        this.#buf = this.#buf.subarray(sep + 4);
        this.#emit('open');
      }
      // Drain complete server frames (unmasked: a server MUST NOT mask). The package decoder requires
      // a mask, so decode server frames inline here.
      for (;;) {
        const f = this.#readServerFrame(this.#buf);
        if (!f) return;
        this.#buf = this.#buf.subarray(f.consumed);
        if (f.opcode === OPCODE.binary || f.opcode === OPCODE.text) {
          // Deliver a REALM-LOCAL ArrayBuffer: a real browser hands the page a same-realm ArrayBuffer,
          // but a Node Buffer's .buffer is from Node's realm and fails the client's `instanceof
          // ArrayBuffer` check under jsdom. Copy into a realm-local typed array (this file runs in the
          // jsdom realm) so the shipped `mountWtermClient` consumes it exactly as in a browser.
          const view = new Uint8Array(f.payload.length);
          view.set(f.payload);
          this.#emit('message', { data: view.buffer });
        } else if (f.opcode === OPCODE.close) {
          this.close();
          return;
        }
      }
    }
    #readServerFrame(buf: Buffer): { opcode: number; payload: Buffer; consumed: number } | undefined {
      if (buf.length < 2) return undefined;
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
        len = buf.readUInt32BE(offset + 4);
        offset += 8;
      }
      const maskLen = masked ? 4 : 0;
      if (buf.length < offset + maskLen + len) return undefined;
      let payload: Buffer;
      if (masked) {
        const mask = buf.subarray(offset, offset + 4);
        offset += 4;
        payload = Buffer.alloc(len);
        for (let i = 0; i < len; i++) payload[i] = buf[offset + i]! ^ mask[i & 3]!;
      } else {
        payload = buf.subarray(offset, offset + len);
      }
      return { opcode, payload, consumed: offset + len };
    }
    #emit(type: string, ev: { data?: unknown } = {}): void {
      for (const l of this.#listeners[type] ?? []) l(ev);
    }
    addEventListener(type: string, cb: Listener): void {
      (this.#listeners[type] ??= []).push(cb);
    }
    removeEventListener(type: string, cb: Listener): void {
      this.#listeners[type] = (this.#listeners[type] ?? []).filter((l) => l !== cb);
    }
    send(data: ArrayBufferView | ArrayBuffer): void {
      // Client frames MUST be masked (RFC 6455 §5.1). Small payloads only (terminal input).
      const bytes =
        data instanceof ArrayBuffer
          ? new Uint8Array(data)
          : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      const mask = randomBytes(4);
      const header = Buffer.alloc(bytes.length < 126 ? 6 : 8);
      header[0] = 0x80 | OPCODE.binary;
      if (bytes.length < 126) {
        header[1] = 0x80 | bytes.length;
        mask.copy(header, 2);
      } else {
        header[1] = 0x80 | 126;
        header.writeUInt16BE(bytes.length, 2);
        mask.copy(header, 4);
      }
      const masked = Buffer.alloc(bytes.length);
      for (let i = 0; i < bytes.length; i++) masked[i] = bytes[i]! ^ mask[i & 3]!;
      this.#sock.write(Buffer.concat([header, masked]));
    }
    close(): void {
      if (this.readyState === NodeWebSocket.CLOSED) return;
      this.readyState = NodeWebSocket.CLOSED;
      this.#sock.destroy();
    }
  }
  (globalThis as unknown as { WebSocket: unknown }).WebSocket = NodeWebSocket;
}

/** Wait until `cond()` is true or `timeoutMs` elapses (poll every 10ms). */
async function waitFor(cond: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('CLI `0 ui --project` browser e2e — real server → real HTML → real hydrate → live console', () => {
  let result: UiCommandResult | undefined;

  afterEach(async () => {
    await result?.dashboard.stop();
    result = undefined;
    fakeWterm.instances.length = 0;
  });

  it('hydrates the served HTML into a live Solid app + live console (no iframe, no console errors)', async () => {
    installRealWebSocket();
    fakeWterm.instances.length = 0;

    // 1. Boot the REAL single-project server (real node:http binding, fake PTY only).
    result = await runUiCommand(
      { project: 'github:acme/jobs', noOpen: true },
      { auth: anon, log: vi.fn(), serveOptions: { spawner: fakeSpawner } },
    );
    const url = new URL(result.dashboard.url);
    const token = url.searchParams.get('t')!;
    const origin = `http://127.0.0.1:${result.dashboard.port}`;

    // Open the project's console FIRST so the live relay session exists: the served view then embeds
    // the TOKEN-GATED socket URL (a token-less URL would 401 on upgrade). This mirrors the CLI, where
    // the browser opens the page after the server has the session ready.
    await result.dashboard.openProject('jobs');

    // 2. Fetch the REAL served HTML and load it into the jsdom document verbatim.
    const res = await fetch(`${origin}/?t=${token}`);
    expect(res.status).toBe(200);
    const html = await res.text();
    // Sanity: this is the real single-project page (not a list) and carries the hydration payload.
    expect(html).toContain('acme/jobs');
    expect(html).toContain('<script id="__ever_view"');
    expect(html).not.toContain('<iframe');

    // Extract <body> and write it into jsdom so <main> + the embedded view script are the REAL ones.
    const bodyMatch = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(html);
    document.body.innerHTML = bodyMatch ? bodyMatch[1]! : html;
    expect(document.getElementById('__ever_view')).not.toBeNull();
    expect(document.querySelector('main')).not.toBeNull();

    // Capture console.error during hydration (no errors allowed).
    const errors: unknown[][] = [];
    const errSpy = vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => {
      errors.push(a);
    });

    // Run the REAL shipped hydrate(): mount Solid into <main> + open the console relay socket.
    const clients = await hydrate(document);

    // 3. Solid hydrated the inert markup into a live tree showing the project + data-repo card + badge.
    const main = document.querySelector('main')!;
    expect(main.innerHTML.length).toBeGreaterThan(0);
    expect(main.textContent).toContain('jobs'); // project name heading
    expect(main.textContent).toContain('acme/jobs'); // data repo card row
    expect(main.textContent).toContain('Active'); // status badge label
    expect(main.querySelector('[data-console]')).not.toBeNull();
    // Principle 6: no iframe anywhere in the hydrated tree.
    expect(main.innerHTML).not.toContain('<iframe');
    expect(document.body.querySelector('iframe')).toBeNull();

    // 4. A live console: the client opened a REAL socket and the fake PTY's banner streamed in over
    //    the real RFC-6455 round-trip and was written to the terminal.
    expect(clients.length).toBe(1);
    await waitFor(() => fakeWterm.instances.length === 1 && fakeWterm.instances[0]!.writes.length > 0);
    const written = fakeWterm.instances[0]!.writes.join('');
    expect(written).toContain('CLI-CONSOLE-LIVE');

    // No console errors during the whole hydration + console wiring.
    expect(errors).toEqual([]);
    errSpy.mockRestore();

    for (const c of clients) c.dispose();
  }, 30_000);
});
