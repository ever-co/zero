/**
 * @ever-zero/plugin-ui — REAL edge-arm coverage for serve() over the DEFAULT node:http binding.
 *
 * The happy-path e2e suites (serve-http / serve-client-assets) cover the 200/401/101 paths; this
 * suite closes the remaining real arms with a live fetch + a raw RFC 6455 upgrade:
 *   - a token-valid request to a `/_ever/` asset that does NOT resolve → serve()'s `notFound()` 404
 *     (serve.ts 350-354), driven by requesting an allow-listed-but-not-emitted asset (`client.js.map`);
 *   - a console upgrade whose `/console/<name>` segment is a MALFORMED percent-escape → the upgrade
 *     `decodeURIComponent` catch falls back to the raw segment (serve.ts 382-384); the raw name is not
 *     a known project, so the upgrade is refused (401) — proving the catch arm ran without throwing;
 *   - `loopback-only` access (no token) → the served URL + asset URLs carry NO `?t=` (the empty
 *     `tokenQuery()` arm, serve.ts 341) and an unauthenticated GET still 200s.
 *
 * Creds-free: the PTY is faked, the server is real.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect } from 'node:net';
import { randomBytes } from 'node:crypto';

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { serve } from '../src/server/serve.js';
import type { ServedDashboard } from '../src/server/serve.js';
import type { PtyHandle, PtySpawner, PtyStatus } from '../src/console/pty.js';
import type { ResolvedWorkspace } from '../src/workspace/resolve-workspace.js';

const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE_WORKSPACE = join(pkgRoot, 'fixtures', 'ever-workspace');

const fixtureWorkspace = (): ResolvedWorkspace => ({
  root: FIXTURE_WORKSPACE,
  configPath: `${FIXTURE_WORKSPACE}/ever.yml`,
  projectsDir: `${FIXTURE_WORKSPACE}/projects`,
  stateDir: `${FIXTURE_WORKSPACE}/.ever`,
});

class FakePty implements PtyHandle {
  readonly projectName: string;
  readonly pid = 7;
  #status: PtyStatus = 'live';
  kill = vi.fn();
  constructor(projectName: string) {
    this.projectName = projectName;
  }
  status(): PtyStatus {
    return this.#status;
  }
  write(): void {}
  onData(): () => void {
    return () => {};
  }
  onStatus(): () => void {
    return () => {};
  }
  resize(): void {}
}
const fakeSpawner = (): PtySpawner => ({ spawn: (o) => new FakePty(o.projectName) });

async function get(url: string): Promise<{ status: number; body: string }> {
  const res = await fetch(url);
  return { status: res.status, body: await res.text() };
}

/** Raw RFC 6455 handshake; resolve with the HTTP status line code (no frame parsing needed here). */
function rawUpgradeStatus(port: number, path: string, waitMs = 800): Promise<number> {
  return new Promise((resolve_, reject) => {
    const key = randomBytes(16).toString('base64');
    let buf = Buffer.alloc(0);
    let settled = false;
    const sock = connect(port, '127.0.0.1', () => {
      sock.write(
        `GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n` +
          `Upgrade: websocket\r\nConnection: Upgrade\r\n` +
          `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
      );
    });
    const done = (status: number): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      sock.destroy();
      resolve_(status);
    };
    const timer = setTimeout(() => done(0), waitMs);
    sock.on('data', (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      const m = /^HTTP\/1\.1 (\d{3})/.exec(buf.toString('latin1'));
      if (m) done(Number(m[1]));
    });
    sock.on('error', (e) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(e);
    });
  });
}

describe('serve() edge arms over the REAL node:http binding (creds-free)', () => {
  let dash: ServedDashboard | undefined;

  beforeAll(() => {
    // The asset routes need the built bundle present so the 200 path works; the 404 path below asks
    // for an allow-listed-but-not-emitted file (client.js.map), which is null regardless.
    if (!existsSync(join(pkgRoot, 'dist/client/client.js'))) {
      const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
      execFileSync(pnpm, ['run', 'build:client'], { cwd: pkgRoot, stdio: 'pipe', shell: true });
    }
  }, 180_000);

  afterEach(async () => {
    await dash?.stop();
    dash = undefined;
  });

  it('404s a token-valid request to a /_ever/ asset that does not resolve (notFound arm)', async () => {
    dash = await serve({ workspace: fixtureWorkspace(), spawner: fakeSpawner() });
    const token = new URL(dash.url).searchParams.get('t')!;
    const origin = `http://127.0.0.1:${dash.port}`;

    // `client.js.map` is allow-listed but not emitted by this build → readClientAsset() returns null →
    // serve() returns its 404 `notFound()` body (status 404, "Not found").
    const missing = await get(`${origin}/_ever/client.js.map?t=${token}`);
    expect(missing.status).toBe(404);
    expect(missing.body).toBe('Not found');
  });

  it('refuses a console upgrade with a malformed %-escape name (decode catch → raw → unknown → 401)', async () => {
    dash = await serve({ workspace: fixtureWorkspace(), spawner: fakeSpawner() });
    const token = new URL(dash.url).searchParams.get('t')!;
    // A lone '%' is not a valid percent-escape → decodeURIComponent throws → the upgrade catch uses the
    // raw '%' segment, which is not a known project → the upgrade is refused (401), never 101.
    const status = await rawUpgradeStatus(dash.port, `/console/%?t=${token}`);
    expect(status).toBe(401);
  });

  it('serves a token-LESS URL under loopback-only access (empty tokenQuery arm)', async () => {
    dash = await serve({
      workspace: fixtureWorkspace(),
      spawner: fakeSpawner(),
      access: { mode: 'loopback-only' },
    });
    // No token in the served URL, and a bare GET still 200s (gating disabled by design).
    expect(dash.url).not.toContain('?t=');
    const origin = `http://127.0.0.1:${dash.port}`;
    const page = await get(`${origin}/`);
    expect(page.status).toBe(200);
    // The embedded asset tags carry NO token query either (the empty tokenQuery() arm).
    expect(page.body).toContain('/_ever/client.js');
    expect(page.body).not.toContain('client.js?t=');
  });
});
