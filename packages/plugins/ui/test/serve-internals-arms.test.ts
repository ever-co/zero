/**
 * @ever-zero/plugin-ui — honest branch-arm closure for serve()'s spawn + access-probe arms (serve.ts 299,
 * 316), driven DIRECTLY through a fake binding (no socket) for determinism.
 *
 *   - line 299: a `consoleCommand` with NO `args` fn → `cmd.args?.(name) ?? ['console', name]` takes
 *     the default-args arm when opening a project console;
 *   - line 316: `refreshAccess` short-circuits when an accessPort IS supplied but there is no
 *     workspaceModel (single-project mode) — the `!workspaceModel` arm of the early return.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { serve } from '../src/server/serve.js';
import type { ServedDashboard, ServerBinding } from '../src/server/serve.js';
import type { ResolvedWorkspace } from '../src/workspace/resolve-workspace.js';
import type { PtyHandle, PtySpawner, PtyStatus, PtySpawnOptions } from '../src/console/pty.js';
import { singleProjectFromDataRepo } from '../src/model/single-project.js';

const FIXTURE_WORKSPACE = join(fileURLToPath(new URL('../fixtures', import.meta.url)), 'ever-workspace');
const fixtureWorkspace = (): ResolvedWorkspace => ({
  root: FIXTURE_WORKSPACE,
  configPath: `${FIXTURE_WORKSPACE}/ever.yml`,
  projectsDir: `${FIXTURE_WORKSPACE}/projects`,
  stateDir: `${FIXTURE_WORKSPACE}/.ever`,
});

const fakeBinding: ServerBinding = {
  listen: async () => {},
  close: async () => {},
  socketBase: (port) => `ws://127.0.0.1:${port}`,
};

class FakePty implements PtyHandle {
  readonly projectName: string;
  readonly pid = 1;
  #s: PtyStatus = 'live';
  constructor(n: string) {
    this.projectName = n;
  }
  status(): PtyStatus {
    return this.#s;
  }
  write(): void {}
  onData(): () => void {
    return () => {};
  }
  onStatus(): () => void {
    return () => {};
  }
  resize(): void {}
  kill(): void {}
}

let dash: ServedDashboard | undefined;
afterEach(async () => {
  await dash?.stop();
  dash = undefined;
});

describe('serve() — console spawn default-args arm (serve.ts 299)', () => {
  it('opens a console with the DEFAULT [console, <name>] args when consoleCommand has no args fn', async () => {
    const seen: PtySpawnOptions[] = [];
    const spawner: PtySpawner = {
      spawn: (o) => {
        seen.push(o);
        return new FakePty(o.projectName);
      },
    };
    dash = await serve({
      workspace: fixtureWorkspace(),
      spawner,
      binding: fakeBinding,
      // A consoleCommand whose `args` is omitted → `cmd.args?.(name) ?? ['console', name]` default arm.
      consoleCommand: { command: 'my-agent' },
    });
    await dash.openProject('acme-careers');
    expect(seen).toHaveLength(1);
    expect(seen[0]!.command).toBe('my-agent');
    expect(seen[0]!.args).toEqual(['console', 'acme-careers']); // the default-args arm
  });
});

describe('serve() — refreshAccess short-circuit in single-project mode (serve.ts 316)', () => {
  it('does NOT probe (no workspaceModel) even when an accessPort is supplied (single-project)', async () => {
    const probe = vi.fn(async () => 'ok' as const);
    const model = singleProjectFromDataRepo({
      name: 'solo',
      dataRepo: { host: 'github', owner: 'a', repo: 'solo' },
    });
    dash = await serve({
      model,
      spawner: { spawn: (o) => new FakePty(o.projectName) },
      binding: fakeBinding,
      accessPort: { probe },
    });
    await dash.openProject('solo'); // refreshAccess runs but returns early (no workspaceModel)
    await new Promise((r) => setTimeout(r, 5));
    expect(probe).not.toHaveBeenCalled();
  });

  it('refreshAccess returns undefined for an accessPort + workspace but an UNKNOWN project (the `!entry` arm)', async () => {
    const probe = vi.fn(async () => 'ok' as const);
    dash = await serve({
      workspace: fixtureWorkspace(),
      spawner: { spawn: (o) => new FakePty(o.projectName) },
      binding: fakeBinding,
      accessPort: { probe },
    });
    // openProject on a name that is NOT in the registry → refreshAccess finds no entry → returns early
    // WITHOUT probing (the `if (!entry) return undefined` arm). openProject itself still spawns a PTY.
    await dash.openProject('no-such-project');
    await new Promise((r) => setTimeout(r, 5));
    expect(probe).not.toHaveBeenCalled();
  });

  it('opens a project with NO accessPort configured (the `!opts.accessPort` early-return arm)', async () => {
    // openProject still kicks off refreshAccess, which returns immediately because no accessPort is set
    // — exercising the `!opts.accessPort` arm of the early return (the workspace-mode counterpart of
    // the single-project case above).
    dash = await serve({
      workspace: fixtureWorkspace(),
      spawner: { spawn: (o) => new FakePty(o.projectName) },
      binding: fakeBinding,
      // accessPort intentionally omitted.
    });
    const session = await dash.openProject('acme-careers');
    expect(session).toBeTruthy();
    expect(session.socketUrl).toContain('/console/acme-careers');
  });
});

describe('serve() — upgrade wiring refuses a non-/console route (serve.ts 378)', () => {
  it('refuses (returns null) a token-valid upgrade to a path that is not /console/<name>', async () => {
    // Capture the ServerWiring the binding receives so we can drive upgrade() directly with a valid
    // token but a non-console pathname → the `if (!m) return null` arm (route regex miss).
    let wiring: import('../src/server/serve.js').ServerWiring | undefined;
    const capturingBinding: ServerBinding = {
      listen: async (_h, _p, w) => {
        wiring = w;
      },
      close: async () => {},
      socketBase: (port) => `ws://127.0.0.1:${port}`,
    };
    dash = await serve({
      workspace: fixtureWorkspace(),
      spawner: { spawn: (o) => new FakePty(o.projectName) },
      binding: capturingBinding,
      access: { mode: 'loopback-only' }, // no token → upgrade passes the token check, fails the route check
    });
    expect(wiring).toBeDefined();
    // A valid (token-less) upgrade to a NON-console path → route regex miss → null (refused).
    expect(wiring!.upgrade('/not-a-console-route')).toBeNull();
    // And a console route to an UNKNOWN project is also refused (the `!known` arm).
    expect(wiring!.upgrade('/console/does-not-exist')).toBeNull();
    // A console route to a KNOWN project returns an attach fn (the happy arm, for contrast).
    expect(typeof wiring!.upgrade('/console/acme-careers')).toBe('function');
  });
});
