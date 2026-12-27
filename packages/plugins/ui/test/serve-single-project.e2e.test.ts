/**
 * REAL end-to-end of `0 ui --project <repo>` SINGLE-PROJECT mode (Phase 4 gate).
 *
 * Boots runUiCommand({ project }) with the DEFAULT node:http binding (NO fake binding) over a fake
 * data repo (no workspace registry on disk) on an ephemeral port, then drives the served app with a
 * real `fetch()` and a raw RFC 6455 WebSocket:
 *   - GET /?t=<token>            → 200 single-project HTML (the project name, the data repo, the
 *                                  hydration tags) and NO multi-project "New project" affordance.
 *   - GET /_ever/client.js?t=…   → 200 the built bundle (so the page can hydrate into Solid).
 *   - WS  /console/<name>?t=…    → 101 + the fake PTY banner over a real frame.
 *   - the page never contains an `<iframe>` (Principle 6).
 *
 * Creds-free: the PTY is faked (no real process, no workspace, no GitHub), the server is real.
 */
import { connect } from 'node:net';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { runUiCommand } from '../src/command/ui-command.js';
import type { UiCommandResult } from '../src/command/ui-command.js';
import type { EverAuthAdapter } from '../src/auth/contract.js';
import type { PtyHandle, PtySpawner, PtyStatus } from '../src/console/pty.js';

const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** A fake PTY that emits a fixed banner shortly after spawn so a connected socket receives bytes. */
class FakePty implements PtyHandle {
  readonly projectName: string;
  readonly pid = 7;
  #listeners = new Set<(c: Uint8Array) => void>();
  kill = vi.fn();
  constructor(projectName: string) {
    this.projectName = projectName;
    setTimeout(() => {
      for (const l of this.#listeners) l(new TextEncoder().encode('SINGLE-CONSOLE-READY'));
    }, 10);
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

async function get(url: string): Promise<{ status: number; body: string; contentType: string | null }> {
  const res = await fetch(url);
  return { status: res.status, body: await res.text(), contentType: res.headers.get('content-type') };
}

/** Raw RFC 6455 handshake → resolve with the HTTP status + the first server data-frame payload. */
function rawWsExchange(port: number, path: string, waitMs = 1200): Promise<{ status: number; firstFramePayload?: string }> {
  return new Promise((resolveP, reject) => {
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
      resolveP(v);
    };
    const timer = setTimeout(() => done({ status }), waitMs);
    sock.on('data', (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      if (status === 0) {
        const m = /^HTTP\/1\.1 (\d{3})/.exec(buf.toString('latin1'));
        if (m) status = Number(m[1]);
      }
      if (status !== 0 && status !== 101) return done({ status });
      const sep = buf.indexOf('\r\n\r\n');
      if (status === 101 && sep >= 0) {
        const frame = buf.subarray(sep + 4);
        if (frame.length >= 2) {
          const len = frame[1]! & 0x7f;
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

describe('0 ui --project single-project mode over the REAL node:http binding (creds-free)', () => {
  let result: UiCommandResult | undefined;

  beforeAll(() => {
    if (!existsSync(join(pkgRoot, 'dist/client/client.js'))) {
      const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
      execFileSync(pnpm, ['run', 'build:client'], { cwd: pkgRoot, stdio: 'pipe', shell: true });
    }
  }, 180_000);

  afterEach(async () => {
    await result?.dashboard.stop();
    result = undefined;
  });

  it('serves the single-project app + a live console for a bare data repo, no iframe', async () => {
    result = await runUiCommand(
      { project: 'github:acme/jobs', noOpen: true },
      { auth: anon, log: vi.fn(), serveOptions: { spawner: fakeSpawner } },
    );
    const token = new URL(result.dashboard.url).searchParams.get('t')!;
    const origin = `http://127.0.0.1:${result.dashboard.port}`;

    // The single-project page: the project name + data repo, the hydration tags, NO list affordance.
    const page = await get(`${origin}/?t=${token}`);
    expect(page.status).toBe(200);
    expect(page.body).toContain('jobs');
    expect(page.body).toContain('acme/jobs');
    expect(page.body).toContain('<script id="__ever_view"');
    expect(page.body).toContain('/_ever/client.js');
    expect(page.body).not.toContain('New project');
    expect(page.body).not.toContain('<iframe');

    // The client bundle serves (so the browser can hydrate the inert markup into Solid).
    const js = await get(`${origin}/_ever/client.js?t=${token}`);
    expect(js.status).toBe(200);
    expect(js.contentType).toContain('javascript');

    // A live console: open the project, then a real token-gated WS upgrade streams the fake PTY.
    await result.dashboard.openProject('jobs');
    const ok = await rawWsExchange(result.dashboard.port, `/console/jobs?t=${token}`);
    expect(ok.status).toBe(101);
    expect(ok.firstFramePayload).toBe('SINGLE-CONSOLE-READY');

    // A bad token is refused on the socket too.
    const bad = await rawWsExchange(result.dashboard.port, `/console/jobs?t=wrong`, 600);
    expect(bad.status).toBe(401);
  });
});
