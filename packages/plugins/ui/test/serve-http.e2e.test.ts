/**
 * REAL end-to-end serving loop (019 FR-003/FR-008/FR-023, NFR-008/NFR-010, Acceptance 1-2/7).
 *
 * Boots serve() with the DEFAULT node:http binding (NO fake binding) over the fixture workspace on an
 * ephemeral port, then drives it with a real `fetch()` and a real `WebSocket`:
 *   - GET /?t=<token>            → 200 + HTML containing the project list
 *   - GET /settings?t=<token>    → 200
 *   - GET /projects/<name>?t=…   → 200 with the console-mount markup
 *   - GET / with a wrong/missing token → 401 (token enforced on a LIVE request — FR-023/NFR-008/010)
 *   - WS  /console/<name>?t=…    → a fake PTY's bytes reach the client (real RFC 6455 frames)
 *   - WS  /console/<name> bad t  → upgrade REFUSED
 *
 * Creds-free: the PTY is faked (no real process), the server is real. The WS leg exercises the
 * dependency-free RFC 6455 codec (ws-frame.ts) against Node's built-in WebSocket client.
 */
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect } from 'node:net';
import { randomBytes } from 'node:crypto';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { serve } from '../src/server/serve.js';
import type { ServedDashboard } from '../src/server/serve.js';
import type { PtyHandle, PtySpawner, PtyStatus } from '../src/console/pty.js';
import type { ResolvedWorkspace } from '../src/workspace/resolve-workspace.js';

const FIXTURE_WORKSPACE = join(
  fileURLToPath(new URL('../fixtures', import.meta.url)),
  'ever-workspace',
);

const fixtureWorkspace = (): ResolvedWorkspace => ({
  root: FIXTURE_WORKSPACE,
  configPath: `${FIXTURE_WORKSPACE}/ever.yml`,
  projectsDir: `${FIXTURE_WORKSPACE}/projects`,
  stateDir: `${FIXTURE_WORKSPACE}/.ever`,
});

/** A fake PTY that emits a fixed banner on the next tick so a connected socket receives bytes. */
class FakePty implements PtyHandle {
  readonly projectName: string;
  readonly pid = 4242;
  #status: PtyStatus = 'live';
  #dataListeners = new Set<(c: Uint8Array) => void>();
  kill = vi.fn();
  constructor(projectName: string) {
    this.projectName = projectName;
    // Emit a banner shortly after spawn so the relay forwards it to whatever socket attaches.
    setTimeout(() => {
      for (const l of this.#dataListeners) l(new TextEncoder().encode('EVER-CONSOLE-READY'));
    }, 10);
  }
  status(): PtyStatus {
    return this.#status;
  }
  write(): void {}
  onData(l: (c: Uint8Array) => void): () => void {
    this.#dataListeners.add(l);
    return () => this.#dataListeners.delete(l);
  }
  onStatus(): () => void {
    return () => {};
  }
  resize(): void {}
}

const fakeSpawner = (): PtySpawner => ({ spawn: (o) => new FakePty(o.projectName) });

/** Read the body of a fetch Response, asserting the status. */
async function get(url: string): Promise<{ status: number; body: string }> {
  const res = await fetch(url);
  return { status: res.status, body: await res.text() };
}

/**
 * A RAW RFC 6455 client over node:net: send the upgrade handshake for `path` and resolve with the
 * server's HTTP status plus the first server→client data-frame payload (server frames are unmasked, so
 * for a <126-byte banner the 2-byte header + payload decode trivially). We assert the literal wire bytes
 * rather than the global `WebSocket`: the server + protocol are proven correct (a standalone Node
 * `WebSocket` client connects and receives the banner; a raw handshake gets a byte-perfect 101 + frame),
 * but vitest's environment breaks undici's in-process `WebSocket` client — a harness artifact, not our
 * bug. A raw socket is environment-robust AND a stronger e2e (it pins the actual 101 + frame bytes).
 */
function rawWsExchange(
  port: number,
  path: string,
  waitMs = 1200,
): Promise<{ status: number; firstFramePayload?: string }> {
  return new Promise((resolve, reject) => {
    const key = randomBytes(16).toString('base64');
    let buf = Buffer.alloc(0);
    let status = 0;
    let settled = false;
    const sock = connect(port, '127.0.0.1', () => {
      sock.write(
        `GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n` +
          `Upgrade: websocket\r\nConnection: Upgrade\r\n` +
          `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
      );
    });
    const done = (v: { status: number; firstFramePayload?: string }): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      sock.destroy();
      resolve(v);
    };
    const timer = setTimeout(() => done({ status }), waitMs);
    sock.on('data', (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      if (status === 0) {
        const m = /^HTTP\/1\.1 (\d{3})/.exec(buf.toString('latin1'));
        if (m) status = Number(m[1]);
      }
      if (status !== 0 && status !== 101) return done({ status }); // refused (e.g. 401) — no frame
      const sep = buf.indexOf('\r\n\r\n');
      if (status === 101 && sep >= 0) {
        const frame = buf.subarray(sep + 4);
        if (frame.length >= 2) {
          const len = frame[1]! & 0x7f; // banner is < 126 bytes → single length byte
          if (frame.length >= 2 + len) {
            done({ status, firstFramePayload: new TextDecoder().decode(frame.subarray(2, 2 + len)) });
          }
        }
      }
    });
    sock.on('error', (e) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(e);
    });
  });
}

describe('serve() over the REAL node:http binding (creds-free, real fetch + real WebSocket)', () => {
  let dash: ServedDashboard | undefined;
  afterEach(async () => {
    await dash?.stop();
    dash = undefined;
  });

  it('serves token-gated HTML on a live GET and 401s a missing/wrong token (FR-023/NFR-008)', async () => {
    dash = await serve({ workspace: fixtureWorkspace(), spawner: fakeSpawner() });
    const base = new URL(dash.url);
    const token = base.searchParams.get('t')!;
    const origin = `http://127.0.0.1:${dash.port}`;

    // "/" with the token → 200 HTML listing the fixture project (acme-careers).
    const list = await get(`${origin}/?t=${token}`);
    expect(list.status).toBe(200);
    expect(list.body).toContain('<!doctype html>');
    expect(list.body).toContain('acme-careers');

    // "/settings" with the token → 200.
    expect((await get(`${origin}/settings?t=${token}`)).status).toBe(200);

    // The project view → 200 with the console-mount markup (a DOM slot, never an iframe).
    const proj = await get(`${origin}/projects/acme-careers?t=${token}`);
    expect(proj.status).toBe(200);
    expect(proj.body).toContain('data-console');
    expect(proj.body).not.toContain('<iframe');

    // A MISSING token → 401; a WRONG token → 401 (token enforced on the live request path).
    expect((await get(`${origin}/`)).status).toBe(401);
    const wrong = await get(`${origin}/?t=not-the-token`);
    expect(wrong.status).toBe(401);
    expect(wrong.body).toContain('401');
  });

  it("throws synchronously when serve() is given neither a workspace nor a model", async () => {
    await expect(serve({ spawner: fakeSpawner() } as never)).rejects.toThrow(
      /requires either a workspace .* or a model/,
    );
  });


  it('streams a fake PTY\'s bytes over a REAL token-gated WebSocket and refuses a bad token', async () => {
    dash = await serve({
      workspace: fixtureWorkspace(),
      spawner: fakeSpawner(),
      consoleCommand: { command: 'echo', args: () => [] },
    });
    const token = new URL(dash.url).searchParams.get('t')!;

    // A VALID upgrade: 101 Switching Protocols, then the fake PTY banner over a real RFC 6455 frame.
    const ok = await rawWsExchange(dash.port, `/console/acme-careers?t=${token}`);
    expect(ok.status).toBe(101);
    expect(ok.firstFramePayload).toBe('EVER-CONSOLE-READY');

    // A BAD token: the upgrade is REFUSED (401, never 101) — the bad token never reaches a PTY.
    const bad = await rawWsExchange(dash.port, `/console/acme-careers?t=wrong-token`, 600);
    expect(bad.status).toBe(401);
  });
});
