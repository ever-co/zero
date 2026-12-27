/**
 * @ever-zero/git-github — default-export plugin boot/wiring (FR-002, FR-018, FR-020).
 *
 * git-gitlab and git-generic each have a `default-export.boot.test`; git-github did NOT — its plugin
 * default export's `GitProviderRef` registration and its no-fallback wiring contract were asserted by
 * COMPILATION only, never behaviorally. This closes that gap by exercising the real default export:
 *
 *   - the default export `provides` exactly ONE winner for `GitProviderRef` (ever.git, §32), as a
 *     `lifetime: 'singleton'` FACTORY over the plugin context (FR-002);
 *   - that factory THROWS an actionable "not configured" error when the kernel never called
 *     `configureGitHub(...)` — there is NO unauthenticated fallback (FR-018/FR-020, §75.3);
 *   - after `configureGitHub({ config, secrets })`, the factory builds a real `GitHubProvider` that
 *     (a) is structurally a kernel `GitProvider` (exposes `resolveRef`), and (b) threads the resolved
 *     ever.yml `repo` slug + working `dir` THROUGH to a working data-plane — proven behaviorally by
 *     driving `resolveRef` and asserting the (mocked) isomorphic-git ran against the configured dir/ref
 *     and returned its commit oid as the dataVersion hash (FR-008). Config flowing to a live provider.
 *
 * Creds-free + offline: every IO dependency (`isomorphic-git`, its http transport, `node:fs`) is
 * mocked and the secrets resolver is an in-memory map — NO network, remote, host API, model, or real
 * secret. Mirrors git-gitlab's `default-export.boot.test.ts` shape.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ── Mock the data-plane IO BEFORE importing the package (vi.mock factories are hoisted) ──────────
// git-github's data-plane bundles `isomorphic-git` + `isomorphic-git/http/node` and reads `node:fs`.
// `resolveRef(repo, ref)` → `dataVersion(ref)` calls ONLY `git.resolveRef({ ref })` and returns that
// oid as the hash, so a `resolveRef` mock returning a fixed oid is the whole data-plane these tests need.

const { igit } = vi.hoisted(() => ({
  igit: {
    resolveRef: vi.fn(async () => 'commit-oid-from-config'),
    // Present so the data-plane module loads cleanly even though these tests never reach them.
    clone: vi.fn(async () => undefined),
    pull: vi.fn(async () => undefined),
    readTree: vi.fn(async () => ({ tree: [] as unknown[] })),
    readBlob: vi.fn(async () => ({ blob: new Uint8Array() })),
    readCommit: vi.fn(async () => ({ commit: { tree: 'tree-oid' } })),
    branch: vi.fn(async () => undefined),
    checkout: vi.fn(async () => undefined),
    add: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
    commit: vi.fn(async () => 'newcommitoid'),
    push: vi.fn(async () => ({ ok: true })),
  },
}));

vi.mock('isomorphic-git', () => ({ ...igit, default: igit }));
vi.mock('isomorphic-git/http/node', () => ({ default: {} }));
vi.mock('node:fs', () => {
  const promises = {
    rm: vi.fn(async () => undefined),
    mkdir: vi.fn(async () => undefined),
    writeFile: vi.fn(async () => undefined),
  };
  return { default: { promises }, promises };
});
// The Octokit control-plane is never touched by a resolveRef (data-plane) op; stub it so the module
// graph loads without the real SDK constructing anything.
vi.mock('@octokit/rest', () => ({ Octokit: function Octokit() {} }));

import { GitProviderRef } from '@ever-zero/plugin';
import type { GitProvider as KernelGitProvider, PluginContext } from '@ever-zero/plugin';

import plugin, { configureGitHub, buildGitHubProvider, GitHubProvider } from '../src/index.js';
import type { GitHubConfig, SecretResolver } from '../src/index.js';

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────

/** Pull the single `GitProviderRef` provider factory out of the plugin's default export. */
function resolveFactory(): (ctx: PluginContext) => KernelGitProvider {
  const reg = plugin.provides?.find((p) => p.ref === GitProviderRef);
  if (reg === undefined) throw new Error('plugin does not provide GitProviderRef');
  const impl = reg.impl;
  if (typeof impl !== 'function') throw new Error('GitProviderRef impl is not a factory');
  return impl as (ctx: PluginContext) => KernelGitProvider;
}

/** An in-memory secrets resolver (names → throwaway values; the data-plane is mocked, so unused on the wire). */
function makeSecrets(table: Record<string, string>): SecretResolver {
  return { get: (name: string) => table[name] };
}

/** The least-privilege context a `PluginContext` always carries (the github factory ignores it). */
const ctx = { cache: { write: () => undefined } } as unknown as PluginContext;

beforeEach(() => {
  for (const fn of Object.values(igit)) (fn as ReturnType<typeof vi.fn>).mockClear();
  // Each test owns its wiring; start from a clean (unconfigured) module so the no-fallback path is real.
  configureGitHub(undefined as never);
});

afterEach(() => {
  vi.clearAllMocks();
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────

describe('default export — registration shape (FR-002, §32)', () => {
  it('provides exactly ONE GitProviderRef winner, a singleton factory over the plugin context', () => {
    expect(plugin.name).toBe('@ever-zero/git-github');
    const regs = (plugin.provides ?? []).filter((p) => p.ref === GitProviderRef);
    expect(regs).toHaveLength(1); // one winner for ever.git
    const reg = regs[0]!;
    expect(reg.lifetime).toBe('singleton'); // resolved once at boot (§75.3)
    expect(typeof reg.impl).toBe('function'); // a factory, not an eager value
  });
});

describe('default export — NO unauthenticated fallback when unconfigured (FR-018/FR-020)', () => {
  it('the factory THROWS an actionable error if configureGitHub was never called', () => {
    const factory = resolveFactory();
    // No configureGitHub(...) ran in this test → there is no wiring → the factory must refuse loudly,
    // never silently construct an unauthenticated provider (FR-020). The message names the fix.
    expect(() => factory(ctx)).toThrow(/not configured/);
    expect(() => factory(ctx)).toThrow(/configureGitHub/);
  });

  it('buildGitHubProvider (the underlying builder) refuses identically when unconfigured', () => {
    expect(() => buildGitHubProvider()).toThrow(/not configured/);
  });
});

describe('default export — configured factory threads ever.yml config to a working provider', () => {
  const config: GitHubConfig = {
    repo: 'acme/data',
    tokenEnv: 'GITHUB_TOKEN',
    webhookSecretEnv: 'GITHUB_WEBHOOK_SECRET',
    dir: '/work/acme-data',
  };
  const secrets = makeSecrets({ GITHUB_TOKEN: 'ghp-boot', GITHUB_WEBHOOK_SECRET: 'wh-boot' });

  it('builds a real GitHubProvider that is structurally a kernel GitProvider (exposes resolveRef)', () => {
    configureGitHub({ config, secrets });
    const provider = resolveFactory()(ctx);
    expect(provider).toBeInstanceOf(GitHubProvider);
    expect(typeof provider.resolveRef).toBe('function'); // the @ever-zero/plugin GitProvider shape
    // The provider carries the configured repo slug (facts-only data repo, §45).
    expect((provider as GitHubProvider).repoSlug).toBe('acme/data');
  });

  it('resolveRef resolves a ref against the CONFIGURED dir and returns the commit oid as the dataVersion hash (FR-008)', async () => {
    configureGitHub({ config, secrets });
    const provider = resolveFactory()(ctx);

    const hash = await provider.resolveRef!('ignored-repo-arg', 'refs/heads/main');
    // The hash is exactly the oid the (mocked) data-plane resolved — git's content hash (FR-008).
    expect(hash).toBe('commit-oid-from-config');

    // The data-plane ran against the WORKING DIR the config supplied — proving config threaded through
    // the default-export factory → builder → provider → data-plane, not a hardcoded/derived path.
    expect(igit.resolveRef).toHaveBeenCalledWith(
      expect.objectContaining({ dir: '/work/acme-data', ref: 'refs/heads/main' }),
    );
  });

  it('defaults the working dir to .ever/data-repo when ever.yml omits dir (documented default)', async () => {
    const noDir: GitHubConfig = { repo: 'acme/data', tokenEnv: 'GITHUB_TOKEN' };
    configureGitHub({ config: noDir, secrets });
    const provider = resolveFactory()(ctx);

    await provider.resolveRef!('acme/data', 'main');
    const callDir = (igit.resolveRef.mock.calls[0]![0] as { dir: string }).dir;
    expect(callDir).toBe('.ever/data-repo');
  });

  it('the singleton is resolved once and reused — the same provider serves repeated resolveRef calls', async () => {
    configureGitHub({ config, secrets });
    const provider = resolveFactory()(ctx);

    const a = await provider.resolveRef!('x', 'main');
    const b = await provider.resolveRef!('y', 'develop'); // different repo arg → same configured dir
    expect(a).toBe('commit-oid-from-config');
    expect(b).toBe('commit-oid-from-config');
    for (const call of igit.resolveRef.mock.calls) {
      expect((call[0] as { dir: string }).dir).toBe('/work/acme-data'); // always the configured dir
    }
  });
});
