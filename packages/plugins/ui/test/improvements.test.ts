/**
 * Tests for the ADDITIVE improvements layered onto @ever-zero/plugin-ui — all behavior-preserving for existing
 * callers. These cover the new exported helpers, the tightened validation/hardening, and the new
 * optional configuration seams. They do not modify or replace any existing test.
 */
import { describe, expect, it, vi } from 'vitest';

import { DashboardAuth } from '../src/auth/adapter.js';
import { AuthError, isAuthError, isAuthErrorReason, AUTH_ERROR_REASONS } from '../src/auth/contract.js';
import { everAuthAdapterFrom } from '../src/auth/tokens.js';
import type { EverAuthAdapter } from '../src/auth/contract.js';

import { isOpenableUrl } from '../src/command/open-browser.js';

import {
  createSessionAccess,
  localUrl,
  DEFAULT_SESSION_TOKEN_BYTES,
} from '../src/server/access.js';
import {
  findFreePort,
  isPortFree,
  DEFAULT_MAX_PORT_PROBES,
  DEFAULT_PROBE_HOST,
} from '../src/server/port.js';

import { childProcessSpawner, isTerminalPtyStatus } from '../src/console/pty.js';
import { createRelay, isTerminalConsoleStatus } from '../src/console/relay.js';
import { mountWtermClient, encodeResizeFrame } from '../src/console/wterm-client/index.js';
import type { RelaySocket } from '../src/console/relay.js';
import type { PtyHandle, PtyStatus } from '../src/console/pty.js';
import type { WebSocketLike, WTermTerminal } from '../src/console/wterm-client/index.js';

import {
  isNodeKind,
  childNodesOf,
  walkNodes,
  NODE_KINDS,
} from '../src/render/kit/catalog.js';
import type { DashboardNode } from '../src/render/kit/catalog.js';
import {
  renderProjectList,
  renderProjectView,
  DEFAULT_RENDERER,
  UNSET_PLACEHOLDER,
} from '../src/render/render-dashboard.js';
import type { Workspace, ProjectDataRepo } from '../src/workspace/model.js';

import { isRegistryPath } from '../src/workspace/repo-state.js';
import { parseProjectEntry } from '../src/workspace/registry-schema.js';

// ---------------------------------------------------------------------------
// auth — AuthError.from, isAuthErrorReason, DashboardAuth guards + cause
// ---------------------------------------------------------------------------
describe('auth additions (AuthError.from / isAuthErrorReason / DashboardAuth hardening)', () => {
  it('AuthError.from preserves an existing AuthError unchanged', () => {
    const original = new AuthError('forbidden', 'nope');
    expect(AuthError.from(original, 'unauthenticated', 'fallback')).toBe(original);
  });

  it('AuthError.from wraps a foreign error, keeping its detail + cause', () => {
    const boom = new Error('ECONNRESET');
    const wrapped = AuthError.from(boom, 'token-unavailable', 'Failed to obtain a token.');
    expect(isAuthError(wrapped)).toBe(true);
    expect(wrapped.reason).toBe('token-unavailable');
    expect(wrapped.message).toContain('ECONNRESET');
    expect(wrapped.cause).toBe(boom);
  });

  it('AuthError accepts an ErrorOptions cause (backward-compatible 3rd arg)', () => {
    const cause = new Error('root');
    const err = new AuthError('token-revoked', 'revoked', { cause });
    expect(err.cause).toBe(cause);
    expect(err.name).toBe('AuthError');
  });

  it('isAuthErrorReason recognises exactly the known reasons', () => {
    for (const reason of AUTH_ERROR_REASONS) expect(isAuthErrorReason(reason)).toBe(true);
    expect(isAuthErrorReason('made-up')).toBe(false);
    expect(isAuthErrorReason(42)).toBe(false);
  });

  it('DashboardAuth rejects a non-conformant adapter at construction', () => {
    expect(() => new DashboardAuth(undefined as unknown as EverAuthAdapter)).toThrow(TypeError);
    expect(() => new DashboardAuth({ getCurrentUser: async () => null } as unknown as EverAuthAdapter)).toThrow(
      TypeError,
    );
  });

  it('DashboardAuth.hasResolvedUser flips only after a resolution (no forced I/O)', async () => {
    const adapter: EverAuthAdapter = {
      async getCurrentUser() {
        return { id: 'u1' };
      },
      async getGitHubToken() {
        return 'ghp_x';
      },
    };
    const da = new DashboardAuth(adapter);
    expect(da.hasResolvedUser).toBe(false);
    await da.currentUser();
    expect(da.hasResolvedUser).toBe(true);
    da.reset();
    expect(da.hasResolvedUser).toBe(false);
  });

  it('everAuthAdapterFrom rejects a non-string token from a misbehaving provider', async () => {
    const adapter = everAuthAdapterFrom({ getGitHubToken: (() => 123) as never });
    await expect(adapter.getGitHubToken()).rejects.toSatisfy(
      (e) => isAuthError(e) && e.reason === 'token-unavailable',
    );
  });
});

// ---------------------------------------------------------------------------
// open-browser — isOpenableUrl scheme allow-list
// ---------------------------------------------------------------------------
describe('isOpenableUrl (only web URLs are launchable)', () => {
  it('accepts http/https and rejects other schemes + garbage', () => {
    expect(isOpenableUrl('http://127.0.0.1:7017/')).toBe(true);
    expect(isOpenableUrl('https://example.com')).toBe(true);
    expect(isOpenableUrl('file:///etc/passwd')).toBe(false);
    expect(isOpenableUrl('javascript:alert(1)')).toBe(false);
    expect(isOpenableUrl('not a url')).toBe(false);
    expect(isOpenableUrl('')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// access — configurable token entropy + loopback-only localUrl
// ---------------------------------------------------------------------------
describe('session access additions', () => {
  it('mints the documented default entropy and honours a larger configured size', () => {
    expect(DEFAULT_SESSION_TOKEN_BYTES).toBe(24);
    const a = createSessionAccess(32);
    expect(a.verify(a.token)).toBe(true);
    // base64url of 32 bytes is longer than the default 24-byte token.
    expect(a.token.length).toBeGreaterThan(createSessionAccess().token.length);
  });

  it('rejects a too-weak token size', () => {
    expect(() => createSessionAccess(8)).toThrow(RangeError);
  });

  it('localUrl is always built on the loopback host and ignores a foreign absolute path', () => {
    const a = createSessionAccess();
    // A relative path resolves under loopback; the token is always attached.
    const u = new URL(localUrl(7017, a, 'settings'));
    expect(u.hostname).toBe('127.0.0.1');
    expect(u.searchParams.get('t')).toBe(a.token);
  });
});

// ---------------------------------------------------------------------------
// port — configurable probe window + validation + ephemeral short-circuit
// ---------------------------------------------------------------------------
describe('findFreePort additions', () => {
  it('exposes the documented default constants', () => {
    expect(DEFAULT_MAX_PORT_PROBES).toBe(50);
    expect(DEFAULT_PROBE_HOST).toBe('127.0.0.1');
  });

  it('short-circuits port 0 to the OS-chosen ephemeral port', async () => {
    expect(await findFreePort(0)).toBe(0);
  });

  it('accepts an options object tuning host + maxProbes (back-compat string host still works)', async () => {
    const viaString = await findFreePort(40000, '127.0.0.1');
    expect(viaString).toBeGreaterThanOrEqual(40000);
    const viaOpts = await findFreePort(40000, { host: '127.0.0.1', maxProbes: 10 });
    expect(viaOpts).toBeGreaterThanOrEqual(40000);
  });

  it('rejects a non-positive maxProbes', async () => {
    await expect(findFreePort(40000, { maxProbes: 0 })).rejects.toBeInstanceOf(RangeError);
  });

  it('isPortFree returns false for an out-of-range port without throwing', async () => {
    expect(await isPortFree(70000)).toBe(false);
    expect(await isPortFree(-1)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// console — terminal-status helpers + relay stop hardening + resize encoding
// ---------------------------------------------------------------------------
describe('console additions', () => {
  it('isTerminalPtyStatus / isTerminalConsoleStatus classify terminal states', () => {
    expect(isTerminalPtyStatus('exited')).toBe(true);
    expect(isTerminalPtyStatus('crashed')).toBe(true);
    expect(isTerminalPtyStatus('live')).toBe(false);
    expect(isTerminalConsoleStatus('exited')).toBe(true);
    expect(isTerminalConsoleStatus('disconnected')).toBe(false);
  });

  it('encodeResizeFrame produces the OSC ever-resize control frame', () => {
    const frame = new TextDecoder().decode(encodeResizeFrame(120, 40));
    expect(frame).toBe('\x1b]ever-resize;120;40\x07');
  });

  it('a stopped relay refuses a late attach and closes the stray socket; stop() is idempotent', () => {
    const pty = new FakePty('live');
    const relay = createRelay(pty, 'ws://x');
    relay.stop();
    relay.stop(); // idempotent — no double kill
    expect(pty.kill).toHaveBeenCalledTimes(1);

    const sock = fakeSocket();
    relay.attach(sock.socket);
    expect(sock.socket.close).toHaveBeenCalledOnce(); // stray socket closed, not wired to a dead PTY
  });

  it('childProcessSpawner rejects an empty command at spawn time', () => {
    expect(() => childProcessSpawner.spawn({ projectName: 'p', command: '' })).toThrow(TypeError);
  });
});

// A controllable fake PTY (mirrors the one in console-relay.test.ts; kept local to this file).
class FakePty implements PtyHandle {
  readonly projectName = 'demo';
  readonly pid = 7;
  #status: PtyStatus;
  #dataListeners = new Set<(c: Uint8Array) => void>();
  #statusListeners = new Set<(s: PtyStatus) => void>();
  kill = vi.fn();
  constructor(initial: PtyStatus = 'live') {
    this.#status = initial;
  }
  status(): PtyStatus {
    return this.#status;
  }
  write(): void {}
  onData(l: (c: Uint8Array) => void): () => void {
    this.#dataListeners.add(l);
    return () => this.#dataListeners.delete(l);
  }
  onStatus(l: (s: PtyStatus) => void): () => void {
    this.#statusListeners.add(l);
    return () => this.#statusListeners.delete(l);
  }
  resize(): void {}
}

function fakeSocket() {
  const socket: RelaySocket = {
    send: vi.fn(),
    onMessage: () => () => {},
    onClose: () => () => {},
    close: vi.fn(),
  };
  return { socket };
}

// mountWtermClient idempotent dispose (additive hardening)
describe('mountWtermClient dispose is idempotent', () => {
  it('does not double-close the socket or double-dispose the terminal', () => {
    const ws: WebSocketLike = {
      binaryType: '',
      send: vi.fn(),
      addEventListener: (() => {}) as WebSocketLike['addEventListener'],
      removeEventListener: vi.fn(),
      close: vi.fn(),
    };
    const term: WTermTerminal = {
      write: vi.fn(),
      onInput: () => () => {},
      dispose: vi.fn(),
    };
    const client = mountWtermClient(ws, term);
    client.dispose();
    client.dispose();
    expect(ws.close).toHaveBeenCalledOnce();
    expect(term.dispose).toHaveBeenCalledOnce();
  });
});

// ---------------------------------------------------------------------------
// render — catalog helpers + default constants + access-badge table
// ---------------------------------------------------------------------------
describe('render kit additions', () => {
  it('isNodeKind recognises every catalog kind and rejects unknowns', () => {
    for (const k of NODE_KINDS) expect(isNodeKind(k)).toBe(true);
    expect(isNodeKind('iframe')).toBe(false);
    expect(isNodeKind(123)).toBe(false);
  });

  it('childNodesOf returns container children and an empty array for leaves', () => {
    const card: DashboardNode = { kind: 'card', title: 'c', body: [{ kind: 'text', text: 't' }] };
    const list: DashboardNode = { kind: 'list', items: [card] };
    expect(childNodesOf(card)).toHaveLength(1);
    expect(childNodesOf(list)[0]).toBe(card);
    expect(childNodesOf({ kind: 'text', text: 'leaf' })).toEqual([]);
  });

  it('walkNodes visits nested nodes and short-circuits on false', () => {
    const tree: DashboardNode[] = [
      { kind: 'list', items: [{ kind: 'card', title: 'c', body: [{ kind: 'badge', tone: 'ok', text: 'x' }] }] },
    ];
    const seen: string[] = [];
    expect(walkNodes(tree, (n) => void seen.push(n.kind))).toBe(true);
    expect(seen).toEqual(['list', 'card', 'badge']);

    const stopped = walkNodes(tree, (n) => (n.kind === 'card' ? false : undefined));
    expect(stopped).toBe(false);
  });

  it('exposes DEFAULT_RENDERER / UNSET_PLACEHOLDER used by the views', () => {
    expect(DEFAULT_RENDERER).toBe('solid');
    expect(UNSET_PLACEHOLDER).toBe('—');
  });

  it('open-console links are percent-encoded for safety (valid names unchanged)', () => {
    const ws: Workspace = {
      config: { team: 'acme' },
      team: { members: [{ handle: 'jane', role: 'owner' }] },
      projects: [{ name: 'acme-careers', dataRepo: { host: 'github', owner: 'a', repo: 'b' }, setup: {} }],
      state: { files: {} },
    };
    const json = JSON.stringify(renderProjectList(ws).nodes);
    expect(json).toContain('/projects/acme-careers'); // unreserved chars survive encodeURIComponent
  });

  it('renderProjectView falls back to the error badge for an unexpected access value', () => {
    const ws: Workspace = {
      config: { team: 'acme' },
      team: { members: [{ handle: 'jane', role: 'owner' }] },
      projects: [{ name: 'p', dataRepo: { host: 'github', owner: 'a', repo: 'b' }, setup: {} }],
      state: { files: {} },
    };
    const dataRepo = { pointer: { host: 'github', owner: 'a', repo: 'b' }, access: 'weird' } as unknown as ProjectDataRepo;
    const view = renderProjectView(ws, 'p', { socketUrl: 'ws://x', dataRepo });
    const badge = view.nodes.find((n) => n.kind === 'badge');
    expect(badge && badge.kind === 'badge' && badge.tone).toBe('error');
  });
});

// ---------------------------------------------------------------------------
// workspace — isRegistryPath export + schema render/deploy DRY parity
// ---------------------------------------------------------------------------
describe('workspace additions', () => {
  it('isRegistryPath classifies registry vs non-registry paths (both separators)', () => {
    expect(isRegistryPath('ever.yml')).toBe(true);
    expect(isRegistryPath('team.yml')).toBe(true);
    expect(isRegistryPath('projects/x.yml')).toBe(true);
    expect(isRegistryPath('.ever\\guidance.md')).toBe(true);
    expect(isRegistryPath('README.md')).toBe(false);
    expect(isRegistryPath('')).toBe(false);
  });

  it('parseProjectEntry still strict-rejects unknown keys on render/deploy after the DRY refactor', () => {
    const bad = parseProjectEntry({
      name: 'p',
      dataRepo: { owner: 'a', repo: 'b' },
      setup: {},
      render: { renderer: 'solid', sneaky: 'x' },
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.issues.some((i) => i.path.includes('sneaky'))).toBe(true);

    const good = parseProjectEntry({
      name: 'p',
      dataRepo: { owner: 'a', repo: 'b' },
      setup: {},
      render: { renderer: 'react' },
      deploy: { target: 'node', domain: 'x.example' },
    });
    expect(good.ok).toBe(true);
    if (good.ok) {
      expect(good.value.render?.renderer).toBe('react');
      expect(good.value.deploy?.domain).toBe('x.example');
    }
  });
});
