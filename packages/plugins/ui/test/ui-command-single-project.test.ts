import { describe, expect, it, vi } from 'vitest';

import { runUiCommand } from '../src/command/ui-command.js';
import type { EverAuthAdapter } from '../src/auth/contract.js';
import type { ServerBinding } from '../src/server/serve.js';
import type { PtyHandle, PtySpawner, PtyStatus } from '../src/console/pty.js';

// A fake HTTP/WS binding so no real socket is opened.
const fakeBinding: ServerBinding = {
  listen: async () => {},
  close: async () => {},
  socketBase: (port) => `ws://127.0.0.1:${port}`,
};

class FakePty implements PtyHandle {
  readonly projectName: string;
  readonly pid = 99;
  kill = vi.fn();
  constructor(projectName: string) {
    this.projectName = projectName;
  }
  status(): PtyStatus {
    return 'live';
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
const fakeSpawner: PtySpawner = { spawn: (o) => new FakePty(o.projectName) };

const anon: EverAuthAdapter = {
  async getCurrentUser() {
    return null;
  },
  async getGitHubToken() {
    return null as unknown as string;
  },
};

const baseDeps = () => ({
  auth: anon,
  log: vi.fn(),
  serveOptions: { binding: fakeBinding, spawner: fakeSpawner } as const,
});

describe('runUiCommand --project (single data repo, no workspace)', () => {
  it('serves the SINGLE-project view at "/" with no workspace registry', async () => {
    const result = await runUiCommand({ project: 'github:acme/jobs', noOpen: true }, baseDeps());
    const root = result.dashboard.view('/');
    const json = JSON.stringify(root.nodes);
    // The single project's name + data repo appear; there is NO "New project" list action.
    expect(json).toContain('jobs');
    expect(json).toContain('acme/jobs');
    expect(json).not.toContain('New project');
    expect(json).not.toContain('/projects/new');
  });

  it('parses host:owner/repo and bare owner/repo (defaulting host to github)', async () => {
    const withHost = await runUiCommand({ project: 'gitlab:acme/jobs', noOpen: true }, baseDeps());
    expect(JSON.stringify(withHost.dashboard.view('/').nodes)).toContain('gitlab.com/acme/jobs');

    const bare = await runUiCommand({ project: 'acme/jobs', noOpen: true }, baseDeps());
    expect(JSON.stringify(bare.dashboard.view('/').nodes)).toContain('github.com/acme/jobs');
  });

  it('opens the single project console via the fake PTY', async () => {
    const result = await runUiCommand({ project: 'github:acme/jobs', noOpen: true }, baseDeps());
    const session = await result.dashboard.openProject('jobs');
    expect(session.socketUrl).toContain('/console/jobs');
    // The view at "/" is Live (console-bearing) once a socket URL exists: the IR carries a
    // console-mount node pointing at the (token-gated) relay socket.
    const json = JSON.stringify(result.dashboard.view('/').nodes);
    expect(json).toContain('console-mount');
    expect(json).toContain('/console/jobs');
  });

  it('rejects a malformed --project spec', async () => {
    await expect(
      runUiCommand({ project: 'not-a-repo', noOpen: true }, baseDeps()),
    ).rejects.toThrow();
  });
});
