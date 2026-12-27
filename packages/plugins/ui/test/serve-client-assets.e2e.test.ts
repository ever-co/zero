/**
 * REAL end-to-end serving of the browser CLIENT BUNDLE + the embedded view JSON (Phase 4.5).
 *
 * Boots serve() with the DEFAULT node:http binding over the fixture workspace on an ephemeral port,
 * then drives it with real `fetch()`:
 *   - GET /?t=<token>           → HTML now carries the `#__ever_view` JSON, the `client.css` <link>,
 *                                 and the `client.js` module <script> (so the browser can hydrate).
 *   - GET /_ever/client.js?t=…  → 200 `text/javascript` (the built bundle).
 *   - GET /_ever/client.css?t=… → 200 `text/css`.
 *   - GET /_ever/client.js      → 401 (assets are token-gated like every other route).
 *   - the page never contains an `<iframe>` (Principle 6).
 *
 * Creds-free: the PTY is faked, the server is real. The built `dist/client/*` must exist — the
 * package `build` produces it (and the client-bundle.build test ensures it); this suite builds it on
 * demand if missing so it is order-independent.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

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
  readonly pid = 4242;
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

async function get(url: string): Promise<{ status: number; body: string; contentType: string | null }> {
  const res = await fetch(url);
  return { status: res.status, body: await res.text(), contentType: res.headers.get('content-type') };
}

describe('serve() client-asset + view-JSON e2e (creds-free, real fetch)', () => {
  let dash: ServedDashboard | undefined;

  beforeAll(() => {
    // The bundle must exist for the asset routes to return 200; build it once if absent.
    if (!existsSync(join(pkgRoot, 'dist/client/client.js'))) {
      const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
      execFileSync(pnpm, ['run', 'build:client'], { cwd: pkgRoot, stdio: 'pipe', shell: true });
    }
  }, 180_000);

  afterEach(async () => {
    await dash?.stop();
    dash = undefined;
  });
  afterAll(async () => {
    await dash?.stop();
  });

  it('embeds the view JSON + client asset tags in the HTML', async () => {
    dash = await serve({ workspace: fixtureWorkspace(), spawner: fakeSpawner() });
    const token = new URL(dash.url).searchParams.get('t')!;
    const origin = `http://127.0.0.1:${dash.port}`;

    const page = await get(`${origin}/?t=${token}`);
    expect(page.status).toBe(200);
    expect(page.body).toContain('<script id="__ever_view"');
    expect(page.body).toContain('application/json');
    expect(page.body).toContain('/_ever/client.css');
    expect(page.body).toContain('/_ever/client.js');
    expect(page.body).toContain('type="module"');
    // The asset URLs carry the session token so the browser can fetch them.
    expect(page.body).toContain(`t=${token}`);
    expect(page.body).not.toContain('<iframe');
  });

  it('serves the built client bundle + css, token-gated', async () => {
    dash = await serve({ workspace: fixtureWorkspace(), spawner: fakeSpawner() });
    const token = new URL(dash.url).searchParams.get('t')!;
    const origin = `http://127.0.0.1:${dash.port}`;

    const js = await get(`${origin}/_ever/client.js?t=${token}`);
    expect(js.status).toBe(200);
    expect(js.contentType).toContain('javascript');
    expect(js.body.length).toBeGreaterThan(100);

    const css = await get(`${origin}/_ever/client.css?t=${token}`);
    expect(css.status).toBe(200);
    expect(css.contentType).toContain('css');
    expect(css.body).toContain('rounded-xl');

    // Assets are token-gated like every other route.
    expect((await get(`${origin}/_ever/client.js`)).status).toBe(401);
    expect((await get(`${origin}/_ever/client.js?t=wrong`)).status).toBe(401);
  });
});
