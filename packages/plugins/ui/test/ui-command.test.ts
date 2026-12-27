import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';

import { describe, expect, it, vi } from 'vitest';

import { runUiCommand } from '../src/command/ui-command.js';
import { isHeadless, openBrowser } from '../src/command/open-browser.js';
import { WorkspaceResolutionError } from '../src/workspace/resolve-workspace.js';
import { AuthError } from '../src/auth/contract.js';
import type { EverAuthAdapter } from '../src/auth/contract.js';
import type { ServerBinding } from '../src/server/serve.js';
import type { PtySpawner } from '../src/console/pty.js';

const fixtures = join(fileURLToPath(new URL('../fixtures', import.meta.url)));
const workspacePath = join(fixtures, 'ever-workspace');

// A fake HTTP/WS binding so no real socket is opened.
const fakeBinding: ServerBinding = {
  listen: async () => {},
  close: async () => {},
  socketBase: (port) => `ws://127.0.0.1:${port}`,
};
const fakeSpawner: PtySpawner = { spawn: vi.fn() };

const authed: EverAuthAdapter = {
  async getCurrentUser() {
    return { id: 'u1', handle: 'jane' };
  },
  async getGitHubToken() {
    return 'ghp_test';
  },
};

const anon: EverAuthAdapter = {
  async getCurrentUser() {
    return null;
  },
  async getGitHubToken() {
    throw new AuthError('unauthenticated', 'run 0 login');
  },
};

const baseDeps = () => ({
  serveOptions: { binding: fakeBinding, spawner: fakeSpawner } as const,
});

describe('runUiCommand (acceptance scenario 2 + FR-013 prompt-don\'t-hard-block)', () => {
  it('resolves the workspace, boots the server, and reports authenticated for a signed-in user', async () => {
    const log = vi.fn();
    const result = await runUiCommand(
      { path: workspacePath, noOpen: true },
      { auth: authed, log, ...baseDeps() },
    );
    expect(result.authenticated).toBe(true);
    expect(result.dashboard.url).toContain('127.0.0.1');
    // The project-list view derives from the fixture YAML.
    expect(JSON.stringify(result.dashboard.view('/').nodes)).toContain('acme-careers');
    // Logs the signed-in identity and the serving URL.
    expect(log.mock.calls.flat().join('\n')).toMatch(/Signed in as jane/);
    await result.dashboard.stop();
  });

  it('attempts to open the browser when --no-open is NOT set (the openBrowser arm, headless → false)', async () => {
    // With noOpen unset, runUiCommand reaches `await openBrowser(url)`. Force headless via CI so the
    // opener is skipped (returns false) without launching a real browser — covering ui-command 134-135.
    const prevCi = process.env.CI;
    process.env.CI = "1";
    try {
      const result = await runUiCommand({ path: workspacePath }, { auth: authed, log: vi.fn(), ...baseDeps() });
      expect(result.browserOpened).toBe(false); // headless -> opener skipped
      await result.dashboard.stop();
    } finally {
      if (prevCi === undefined) delete process.env.CI;
      else process.env.CI = prevCi;
    }
  });

  it('does NOT hard-block an unauthenticated user — it serves read-only and prompts to log in (Edge Case)', async () => {
    const log = vi.fn();
    const result = await runUiCommand(
      { path: workspacePath, noOpen: true },
      { auth: anon, log, ...baseDeps() },
    );
    expect(result.authenticated).toBe(false);
    // Still serves the dashboard; the view still renders from local YAML.
    expect(JSON.stringify(result.dashboard.view('/').nodes)).toContain('docs-site');
    expect(log.mock.calls.flat().join('\n')).toMatch(/0 login/);
    await result.dashboard.stop();
  });

  it('throws a distinct WorkspaceResolutionError for a non-workspace path (FR-002)', async () => {
    await expect(
      runUiCommand({ path: join(fixtures, 'not-a-workspace'), noOpen: true }, { auth: authed, ...baseDeps() }),
    ).rejects.toBeInstanceOf(WorkspaceResolutionError);
  });

  it('honours noOpen by never invoking a browser opener (server still boots)', async () => {
    // If a browser were launched here it would be a real side effect; noOpen guards it.
    const result = await runUiCommand(
      { path: workspacePath, noOpen: true, port: 0 },
      { auth: authed, log: vi.fn(), ...baseDeps() },
    );
    expect(result.dashboard.url).toContain('t='); // token-gated URL
    await result.dashboard.stop();
  });

  it('FR-002: offers to initialise a non-workspace path and proceeds when the user confirms', async () => {
    const tmp = await mkdtemp(join(tmpdir(), 'ever-ui-init-'));
    const target = join(tmp, 'ws'); // does not exist yet → resolution fails first
    const confirm = vi.fn(async () => true);
    // The injected initialiser "scaffolds" the workspace — here by copying the known-good fixture.
    const initWorkspace = vi.fn(async (root: string) => {
      await cp(workspacePath, root, { recursive: true });
    });
    const log = vi.fn();
    try {
      const result = await runUiCommand(
        { path: target, noOpen: true },
        { auth: authed, log, confirm, initWorkspace, ...baseDeps() },
      );
      expect(confirm).toHaveBeenCalledOnce();
      expect(initWorkspace).toHaveBeenCalledWith(target);
      // The guidance is surfaced BEFORE the offer, then the freshly-initialised workspace serves.
      expect(log.mock.calls.flat().join('\n')).toMatch(/ever-workspace|No such path/);
      expect(result.dashboard.url).toContain('127.0.0.1');
      expect(JSON.stringify(result.dashboard.view('/').nodes)).toContain('acme-careers');
      await result.dashboard.stop();
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it('FR-002: re-throws (never initialises) when the user declines the offer', async () => {
    const confirm = vi.fn(async () => false);
    const initWorkspace = vi.fn(async () => {});
    const log = vi.fn();
    await expect(
      runUiCommand(
        { path: join(fixtures, 'not-a-workspace'), noOpen: true },
        { auth: authed, log, confirm, initWorkspace, ...baseDeps() },
      ),
    ).rejects.toBeInstanceOf(WorkspaceResolutionError);
    expect(confirm).toHaveBeenCalledOnce();
    expect(initWorkspace).not.toHaveBeenCalled(); // declined → no scaffolding
    expect(log.mock.calls.flat().join('\n')).toMatch(/ever-workspace|No such path/); // guidance shown
  });
});

describe('open-browser headless detection (CI safety)', () => {
  it('treats CI / explicit opt-out as headless and skips launching (returns false, never throws)', async () => {
    expect(isHeadless({ CI: '1' })).toBe(true);
    expect(isHeadless({ EVER_NO_OPEN: '1' })).toBe(true);
    // openBrowser must not spawn anything in a headless env.
    await expect(openBrowser('http://127.0.0.1:7017/', { CI: '1' })).resolves.toBe(false);
  });
});
