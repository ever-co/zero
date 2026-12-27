/**
 * @ever-zero/plugin-ui — honest branch-arm closure for runUiCommand (command/ui-command.ts 103, 119).
 *
 *   - line 103: `if (!(err instanceof WorkspaceResolutionError)) throw err` — a NON-resolution error
 *     from resolveWorkspace (a TypeError from a non-string path) must propagate unchanged, NOT be
 *     turned into the init-offer flow;
 *   - line 119: the signed-in log line `user.handle ?? user.displayName ?? user.id` — exercise the
 *     displayName fallback (no handle) and the id fallback (neither handle nor displayName).
 *
 * Creds-free: a fake binding/spawner so no socket opens; the workspace fixture is on disk.
 */
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

import { runUiCommand } from '../src/command/ui-command.js';
import type { EverAuthAdapter } from '../src/auth/contract.js';
import type { ServerBinding } from '../src/server/serve.js';
import type { PtySpawner } from '../src/console/pty.js';

const workspacePath = join(fileURLToPath(new URL('../fixtures', import.meta.url)), 'ever-workspace');

const fakeBinding: ServerBinding = {
  listen: async () => {},
  close: async () => {},
  socketBase: (port) => `ws://127.0.0.1:${port}`,
};
const fakeSpawner: PtySpawner = { spawn: vi.fn() };
const baseDeps = () => ({ serveOptions: { binding: fakeBinding, spawner: fakeSpawner } as const });

const authWith = (user: Record<string, unknown> | null): EverAuthAdapter => ({
  async getCurrentUser() {
    return user as never;
  },
  async getGitHubToken() {
    return 'ghp_x';
  },
});

describe('runUiCommand — non-WorkspaceResolutionError rethrow (line 103)', () => {
  it('propagates a non-resolution error (TypeError from a non-string path) unchanged', async () => {
    // A non-string `path` makes path.resolve throw a TypeError INSIDE resolveWorkspace — NOT a
    // WorkspaceResolutionError — so runUiCommand rethrows it instead of offering to initialise.
    await expect(
      runUiCommand({ path: { bad: 1 } as unknown as string, noOpen: true }, {
        auth: authWith({ id: 'u' }),
        confirm: async () => true, // even WITH an init offer wired, a non-WRE never reaches it
        initWorkspace: async () => {},
        ...baseDeps(),
      }),
    ).rejects.toBeInstanceOf(TypeError);
  });
});

describe('runUiCommand — signed-in identity log fallback chain (line 119)', () => {
  it('logs displayName when there is no handle', async () => {
    const log = vi.fn();
    const result = await runUiCommand(
      { path: workspacePath, noOpen: true },
      { auth: authWith({ id: 'u1', displayName: 'Eve Q' }), log, ...baseDeps() },
    );
    expect(result.authenticated).toBe(true);
    expect(log.mock.calls.flat().join('\n')).toMatch(/Signed in as Eve Q/);
    await result.dashboard.stop();
  });

  it('logs the id when there is neither handle nor displayName', async () => {
    const log = vi.fn();
    const result = await runUiCommand(
      { path: workspacePath, noOpen: true },
      { auth: authWith({ id: 'user-123' }), log, ...baseDeps() },
    );
    expect(log.mock.calls.flat().join('\n')).toMatch(/Signed in as user-123/);
    await result.dashboard.stop();
  });
});
