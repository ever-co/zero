import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_DASHBOARD_PORT,
  findFreePort,
  isPortFree,
} from '../src/server/port.js';
import {
  createSessionAccess,
  localUrl,
  LOOPBACK_HOST,
} from '../src/server/access.js';
import { serve } from '../src/server/serve.js';
import type { ServerBinding } from '../src/server/serve.js';
import type { PtyHandle, PtySpawner, PtyStatus } from '../src/console/pty.js';
import type { ResolvedWorkspace } from '../src/workspace/resolve-workspace.js';

const FIXTURE_WORKSPACE = join(
  fileURLToPath(new URL('../fixtures', import.meta.url)),
  'ever-workspace',
);

// ---------------------------------------------------------------------------
// port.ts — real loopback probing, no external network
// ---------------------------------------------------------------------------
describe('port resolution (NFR-008 concurrent-instance handling)', () => {
  const open: Array<() => void> = [];
  afterEach(() => {
    for (const close of open.splice(0)) close();
  });

  /** Occupy a real loopback port and resolve the actual number bound. */
  const occupy = (): Promise<number> =>
    new Promise((resolve) => {
      const srv = createServer();
      srv.listen(0, '127.0.0.1', () => {
        const addr = srv.address();
        const port = typeof addr === 'object' && addr ? addr.port : 0;
        open.push(() => srv.close());
        resolve(port);
      });
    });

  it('default port is the documented 7017', () => {
    expect(DEFAULT_DASHBOARD_PORT).toBe(7017);
  });

  it('reports an occupied port as not free and a high port as free', async () => {
    const taken = await occupy();
    expect(await isPortFree(taken)).toBe(false);
    // A fresh ephemeral grab proves the predicate also returns true for a free port.
    const free = await occupy();
    open.pop()?.(); // release it again so it is genuinely free
    expect(await isPortFree(free)).toBe(true);
  });

  it('walks FORWARD past an occupied port to the next free one (no collision)', async () => {
    const taken = await occupy();
    const got = await findFreePort(taken);
    expect(got).toBeGreaterThan(taken);
    expect(await isPortFree(got)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// access.ts — loopback-only bind + per-session capability token
// ---------------------------------------------------------------------------
describe('session access control (NFR-008 — loopback + token-gating)', () => {
  it('binds to loopback only and mints a non-empty random token', () => {
    const a = createSessionAccess();
    expect(a.host).toBe(LOOPBACK_HOST);
    expect(LOOPBACK_HOST).toBe('127.0.0.1'); // never the wildcard 0.0.0.0
    expect(a.token.length).toBeGreaterThan(16);
    expect(createSessionAccess().token).not.toBe(a.token); // fresh per session
  });

  it('verifies its own token (constant-time) and rejects wrong/empty/nullish tokens', () => {
    const a = createSessionAccess();
    expect(a.verify(a.token)).toBe(true);
    expect(a.verify('not-the-token')).toBe(false);
    expect(a.verify('')).toBe(false);
    expect(a.verify(undefined)).toBe(false);
    expect(a.verify(null)).toBe(false);
    expect(a.verify(a.token + 'x')).toBe(false); // length mismatch must not throw
  });

  it('localUrl embeds the session token on the loopback URL', () => {
    const a = createSessionAccess();
    const url = new URL(localUrl(7017, a, '/'));
    expect(url.hostname).toBe('127.0.0.1');
    expect(url.port).toBe('7017');
    expect(url.searchParams.get('t')).toBe(a.token);
  });

  it('configurable modes (NFR-008): loopback-token default, loopback-only, lan-token', () => {
    // default = loopback-token (byte-identical to a zero-arg call): loopback bind + a token.
    const def = createSessionAccess();
    expect(def.mode).toBe('loopback-token');
    expect(def.host).toBe(LOOPBACK_HOST);
    expect(def.token).not.toBeNull();

    // loopback-only: token gating OFF — no token, verify accepts anything, URL carries no `?t=`.
    const lo = createSessionAccess({ mode: 'loopback-only' });
    expect(lo.host).toBe(LOOPBACK_HOST);
    expect(lo.token).toBeNull();
    expect(lo.verify('anything')).toBe(true);
    expect(lo.verify(undefined)).toBe(true);
    expect(new URL(localUrl(7017, lo)).searchParams.has('t')).toBe(false);

    // lan-token: bind the wildcard for LAN reach but stay token-gated; the local URL stays loopback.
    const lan = createSessionAccess({ mode: 'lan-token' });
    expect(lan.host).toBe('0.0.0.0');
    expect(lan.token).not.toBeNull();
    expect(lan.verify(lan.token!)).toBe(true);
    const lanUrl = new URL(localUrl(7017, lan));
    expect(lanUrl.hostname).toBe('127.0.0.1'); // never 0.0.0.0 in the browsable local URL
    expect(lanUrl.searchParams.get('t')).toBe(lan.token);
  });

  it('a bare number arg is still read as tokenBytes (back-compat)', () => {
    const a = createSessionAccess(32);
    expect(a.mode).toBe('loopback-token');
    expect(a.token).not.toBeNull();
    expect(() => createSessionAccess(8)).toThrow(RangeError); // below the floor still throws
  });
});

// ---------------------------------------------------------------------------
// serve.ts — orchestration with a FAKE binding + FAKE spawner (no real http/ws/process)
// ---------------------------------------------------------------------------

/** A fake PTY handle: never touches a real process. */
class FakePty implements PtyHandle {
  readonly projectName: string;
  readonly pid = 4242;
  #status: PtyStatus = 'live';
  constructor(projectName: string) {
    this.projectName = projectName;
  }
  status(): PtyStatus {
    return this.#status;
  }
  setStatus(s: PtyStatus) {
    this.#status = s;
  }
  write(): void {}
  onData(): () => void {
    return () => {};
  }
  onStatus(): () => void {
    return () => {};
  }
  resize(): void {}
  kill = vi.fn();
}

const fakeWorkspace = (root: string): ResolvedWorkspace => ({
  root,
  configPath: `${root}/ever.yml`,
  projectsDir: `${root}/projects`,
  stateDir: `${root}/.ever`,
});

function fakeBinding(): { binding: ServerBinding; listen: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> } {
  const listen = vi.fn(async () => {});
  const close = vi.fn(async () => {});
  return {
    listen,
    close,
    binding: {
      listen,
      close,
      socketBase: (port: number) => `ws://127.0.0.1:${port}`,
    },
  };
}

describe('serve() orchestration (acceptance scenarios 2/5/8 with all IO faked)', () => {
  it('binds loopback-only, serves a tokenised URL, and routes the project-list view', async () => {
    const fixtures = FIXTURE_WORKSPACE;
    const { binding, listen } = fakeBinding();
    const spawn = vi.fn((opts) => new FakePty(opts.projectName));
    const spawner: PtySpawner = { spawn };

    const dash = await serve({
      workspace: fakeWorkspace(fixtures),
      binding,
      spawner,
    });

    // It bound loopback-only (host arg is the loopback host) — NFR-008.
    expect(listen).toHaveBeenCalledOnce();
    expect(listen.mock.calls[0]![0]).toBe('127.0.0.1');

    // The served URL is loopback + a session token.
    const url = new URL(dash.url);
    expect(url.hostname).toBe('127.0.0.1');
    expect(url.searchParams.get('t')).toBeTruthy();

    // "/" routes to the project list derived from the fixture YAML (acceptance scenario 2).
    const list = dash.view('/');
    expect(list.route).toBe('/');
    expect(JSON.stringify(list.nodes)).toContain('acme-careers');

    // "/settings" routes to settings; an unknown route falls back to the list (never throws).
    expect(dash.view('/settings').route).toBe('/settings');
    expect(dash.view('/totally-unknown').route).toBe('/');

    await dash.stop();
    expect(spawn).not.toHaveBeenCalled(); // viewing never spawns a console
  });

  it('openProject spawns exactly one console and reuses the live session (acceptance scenario 5)', async () => {
    const fixtures = FIXTURE_WORKSPACE;
    const { binding } = fakeBinding();
    const ptys: FakePty[] = [];
    const spawn = vi.fn((opts) => {
      const p = new FakePty(opts.projectName);
      ptys.push(p);
      return p;
    });

    const dash = await serve({
      workspace: fakeWorkspace(fixtures),
      binding,
      spawner: { spawn },
      consoleCommand: { command: 'echo', args: (p) => ['console', p] },
    });

    const s1 = await dash.openProject('acme-careers');
    const s2 = await dash.openProject('acme-careers');
    expect(spawn).toHaveBeenCalledOnce(); // reused the live session, did not respawn
    expect(s1).toBe(s2);
    expect(s1.projectName).toBe('acme-careers');
    expect(s1.status()).toBe('live');

    // The project view now reflects the live session's socket URL (token-gated).
    const view = dash.view('/projects/acme-careers');
    expect(JSON.stringify(view.nodes)).toContain('ws://');

    await dash.stop();
    // stop() kills spawned PTYs so no process is left running.
    expect(ptys[0]!.kill).toHaveBeenCalled();
  });

  it('createProject writes a registry entry and refreshes the cached view (acceptance scenario 4)', async () => {
    // Copy the fixture into a tmp dir so the write happens outside the repo.
    const { mkdtempSync, rmSync, cpSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const dir = mkdtempSync(join(tmpdir(), 'ever-serve-'));
    cpSync(FIXTURE_WORKSPACE, dir, { recursive: true });

    try {
      const { binding } = fakeBinding();
      const dash = await serve({ workspace: fakeWorkspace(dir), binding, spawner: { spawn: vi.fn() } });

      expect(JSON.stringify(dash.view('/').nodes)).not.toContain('fresh-project');
      await dash.createProject({ name: 'fresh-project', dataRepo: { owner: 'acme', repo: 'fresh' } });
      // The cache was refreshed from disk, so the new entry now appears.
      expect(JSON.stringify(dash.view('/').nodes)).toContain('fresh-project');

      await dash.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// serve() bind-time walk-forward (NFR-008 — the bind-time half of conflict handling)
// ---------------------------------------------------------------------------
describe('serve() bind-time EADDRINUSE walk-forward (NFR-008 — TOCTOU between probe and bind)', () => {
  /** An EADDRINUSE error shaped exactly like a Node bind failure (carries `code`). */
  const addrInUse = (): Error => Object.assign(new Error('listen EADDRINUSE'), { code: 'EADDRINUSE' });

  /** A binding whose first `failTimes` listen() calls throw EADDRINUSE, then succeed. Records ports. */
  function flakyBinding(failTimes: number): { binding: ServerBinding; ports: number[] } {
    const ports: number[] = [];
    let attempts = 0;
    return {
      ports,
      binding: {
        listen: vi.fn(async (_host: string, port: number) => {
          ports.push(port);
          if (attempts++ < failTimes) throw addrInUse();
        }),
        close: vi.fn(async () => {}),
        socketBase: (port: number) => `ws://127.0.0.1:${port}`,
      },
    };
  }

  it('walks FORWARD to a new port when the live bind hits EADDRINUSE, then serves', async () => {
    const { binding, ports } = flakyBinding(2); // first two binds collide, third succeeds
    const dash = await serve({ workspace: fakeWorkspace(FIXTURE_WORKSPACE), binding, spawner: { spawn: vi.fn() } });

    // It retried past both collisions: three distinct, strictly-increasing ports were attempted.
    expect(ports).toHaveLength(3);
    expect(ports[1]!).toBeGreaterThan(ports[0]!);
    expect(ports[2]!).toBeGreaterThan(ports[1]!);
    // The served dashboard reports the port it actually bound (the last one tried).
    expect(dash.port).toBe(ports[2]!);
    expect(new URL(dash.url).port).toBe(String(ports[2]!));

    await dash.stop();
  });

  it('surfaces a NON-EADDRINUSE bind error without retrying (only port conflicts walk forward)', async () => {
    const boom = Object.assign(new Error('permission denied'), { code: 'EACCES' });
    const listen = vi.fn(async () => {
      throw boom;
    });
    const binding: ServerBinding = { listen, close: vi.fn(async () => {}), socketBase: (p) => `ws://127.0.0.1:${p}` };
    await expect(
      serve({ workspace: fakeWorkspace(FIXTURE_WORKSPACE), binding, spawner: { spawn: vi.fn() } }),
    ).rejects.toThrow('permission denied');
    expect(listen).toHaveBeenCalledOnce(); // a non-conflict error is not walked
  });

  it('honours an explicit pinned port (no walk-forward — the operator wants that exact port)', async () => {
    const { binding } = flakyBinding(1); // would collide once; an explicit port must NOT retry
    await expect(
      serve({ workspace: fakeWorkspace(FIXTURE_WORKSPACE), binding, spawner: { spawn: vi.fn() }, port: 7099 }),
    ).rejects.toThrow('EADDRINUSE');
  });
});
