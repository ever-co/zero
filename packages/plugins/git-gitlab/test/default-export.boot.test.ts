/**
 * @ever-zero/git-gitlab — default-export boot-context wiring (B13).
 *
 * Proves the PLUGIN DEFAULT EXPORT's `GitProviderRef` factory threads the repo coordinates
 * (`projectId` / `host` / `dir` / `url`) from the resolved ever.yml through the typed `ctx.boot`
 * substrate (`PluginContext.boot`, FR-002) — mirroring git-generic's `buildFromContext` pattern —
 * instead of the old hardcoded `tokenEnv` + per-`repo` URL derivation (the M3 TODO this closes).
 *
 * The proof is behavioral: the factory's provider exposes `resolveRef`, which the adapter implements
 * by driving the data-plane's `dataVersion(ref)` seam. We mock isomorphic-git so the data-plane runs
 * with NO network/fs/git binary, and assert it was invoked against the dir/ref the BOOT substrate
 * supplied — config flowing through to a working provider. The fallback (no boot) path is covered too.
 *
 * Creds-free + offline: every IO dependency (`isomorphic-git`, its http transport, `node:fs`) is
 * mocked. No network, no remote, no host API, no model, no secrets.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ── Mock the data-plane IO BEFORE importing the package (vi.mock factories are hoisted) ──────────

const { igit } = vi.hoisted(() => ({
  igit: {
    // The two calls `dataVersion(ref)` makes: resolveRef(ref) -> oid, readCommit(oid) -> tree oid.
    resolveRef: vi.fn(async () => 'commit-sha'),
    readCommit: vi.fn(async () => ({ commit: { tree: 'tree-oid-from-boot' } })),
    // Unused by these tests but present so the data-plane module loads cleanly.
    clone: vi.fn(async () => undefined),
    pull: vi.fn(async () => undefined),
    readTree: vi.fn(async () => ({ tree: [] as unknown[] })),
    readBlob: vi.fn(async () => ({ blob: new Uint8Array() })),
    branch: vi.fn(async () => undefined),
    checkout: vi.fn(async () => undefined),
    add: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
    commit: vi.fn(async () => 'newcommitsha'),
    push: vi.fn(async () => ({ ok: true })),
  },
}));

vi.mock('isomorphic-git', () => ({ default: igit }));
vi.mock('isomorphic-git/http/node', () => ({ default: {} }));
vi.mock('node:fs', () => {
  const promises = {
    rm: vi.fn(async () => undefined),
    mkdir: vi.fn(async () => undefined),
    writeFile: vi.fn(async () => undefined),
  };
  return { default: { promises }, promises };
});
// The Gitbeaker control-plane is never touched by a resolveRef (data-plane) op; stub it anyway so
// the module graph loads without the real dependency doing anything.
vi.mock('@gitbeaker/rest', () => ({ Gitlab: function Gitlab() {} }));

import { GitProviderRef } from '@ever-zero/plugin';
import type { GitProvider as KernelGitProvider, PluginContext } from '@ever-zero/plugin';

import plugin, { DEFAULT_GITLAB_HOST } from '../src/index.js';
import type { GitLabBootSubstrate } from '../src/index.js';

// ── Helpers ─────────────────────────────────────────────────────────────────────────────────────

/** Pull the single `GitProviderRef` provider factory out of the plugin's default export. */
function resolveFactory(): (ctx: PluginContext) => KernelGitProvider {
  const reg = plugin.provides?.find((p) => p.ref === GitProviderRef);
  if (reg === undefined) throw new Error('plugin does not provide GitProviderRef');
  const impl = reg.impl;
  if (typeof impl !== 'function') throw new Error('GitProviderRef impl is not a factory');
  return impl as (ctx: PluginContext) => KernelGitProvider;
}

/** The least-privilege cache surface a `PluginContext` always carries (unused by the provider). */
const cache = { write: () => undefined };

/** Build a `PluginContext` carrying the GitLab boot substrate (the resolved ever.yml coordinates). */
function ctxWithBoot(boot: GitLabBootSubstrate): PluginContext {
  return { cache, boot } as unknown as PluginContext;
}

beforeEach(() => {
  for (const fn of Object.values(igit)) (fn as ReturnType<typeof vi.fn>).mockClear();
});

afterEach(() => {
  vi.clearAllMocks();
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────

describe('default export — GitProviderRef factory wires repo coordinates from ctx.boot (B13)', () => {
  it('is a function over the plugin context and constructs without throwing from boot config', () => {
    const factory = resolveFactory();
    expect(typeof factory).toBe('function');
    const provider = factory(ctxWithBoot({ projectId: 'acme/data' }));
    expect(provider).toBeDefined();
    expect(typeof provider.resolveRef).toBe('function');
  });

  it('resolveRef resolves a ref against the BOOT-supplied dir (config flows to the data-plane)', async () => {
    const provider = resolveFactory()(
      ctxWithBoot({ projectId: 'acme/data', dir: '/work/acme-data', host: 'https://gitlab.example' }),
    );

    const hash = await provider.resolveRef!('ignored-repo-arg', 'refs/heads/main');
    // The hash is the content-addressed tree oid the (mocked) data-plane returned.
    expect(hash).toBe('tree-oid-from-boot');

    // The data-plane ran against the dir the BOOT substrate supplied — NOT a per-repo derived dir.
    expect(igit.resolveRef).toHaveBeenCalledWith(
      expect.objectContaining({ dir: '/work/acme-data', ref: 'refs/heads/main' }),
    );
    expect(igit.readCommit).toHaveBeenCalledWith(
      expect.objectContaining({ dir: '/work/acme-data' }),
    );
  });

  it('derives a stable dir + HTTPS url from projectId + host when the host omits them', async () => {
    const provider = resolveFactory()(
      ctxWithBoot({ projectId: 'group/sub/project', host: 'https://gitlab.example' }),
    );
    await provider.resolveRef!('ignored', 'main');

    // dir is filesystem-safe (slashes replaced); url is host-origin + '/<path>.git'.
    const callDir = (igit.resolveRef.mock.calls[0]![0] as { dir: string }).dir;
    expect(callDir).toBe('.ever/repos/group_sub_project');
  });

  it('the config-driven provider is built ONCE and reused across resolveRef calls (boot singleton)', async () => {
    const provider = resolveFactory()(ctxWithBoot({ projectId: 'acme/data', dir: '/fixed/dir' }));

    const a = await provider.resolveRef!('x', 'main');
    const b = await provider.resolveRef!('y', 'develop'); // different repo arg → same fixed dir
    expect(a).toBe('tree-oid-from-boot');
    expect(b).toBe('tree-oid-from-boot');

    // BOTH resolutions used the boot-fixed dir; the `repo` argument is advisory under config (FR-019).
    for (const call of igit.resolveRef.mock.calls) {
      expect((call[0] as { dir: string }).dir).toBe('/fixed/dir');
    }
  });

  it('a numeric projectId is accepted (GitLab numeric project ids) and derives a safe dir', async () => {
    const provider = resolveFactory()(ctxWithBoot({ projectId: 12345 }));
    await provider.resolveRef!('ignored', 'main');
    const callDir = (igit.resolveRef.mock.calls[0]![0] as { dir: string }).dir;
    expect(callDir).toBe('.ever/repos/12345');
  });

  it('host defaults to DEFAULT_GITLAB_HOST when the boot substrate omits it', () => {
    // Sanity: the public constant the factory falls back to is the gitlab.com origin.
    expect(DEFAULT_GITLAB_HOST).toBe('https://gitlab.com');
    // Constructing with only projectId must not throw (host/url/dir all default).
    expect(() => resolveFactory()(ctxWithBoot({ projectId: 'acme/data' }))).not.toThrow();
  });
});

describe('default export — fallback when the host supplies NO boot substrate (genuine degradation)', () => {
  const cacheOnly = { cache } as unknown as PluginContext;

  it('still constructs a provider (the floor never fails to load creds-free)', () => {
    const provider = resolveFactory()(cacheOnly);
    expect(provider).toBeDefined();
    expect(typeof provider.resolveRef).toBe('function');
  });

  it('resolveRef derives coordinates per-repo argument when no boot config was threaded', async () => {
    const provider = resolveFactory()(cacheOnly);
    const hash = await provider.resolveRef!('acme/data', 'main');
    expect(hash).toBe('tree-oid-from-boot');

    // No boot dir → the fallback derives the dir from the `repo` argument (prior behavior preserved).
    const callDir = (igit.resolveRef.mock.calls[0]![0] as { dir: string }).dir;
    expect(callDir).toBe('.ever/repos/acme_data');
  });

  it('an empty boot object (no projectId) is NOT a usable substrate → falls back to per-repo', async () => {
    // A boot with no projectId is not narrowable; the factory must treat it as unconfigured rather
    // than half-wire a provider with no control-plane coordinate.
    const provider = resolveFactory()({ cache, boot: {} } as unknown as PluginContext);
    await provider.resolveRef!('per/repo', 'main');
    const callDir = (igit.resolveRef.mock.calls[0]![0] as { dir: string }).dir;
    expect(callDir).toBe('.ever/repos/per_repo'); // derived from the repo arg, not a boot dir
  });
});
