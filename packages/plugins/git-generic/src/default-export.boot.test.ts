/**
 * @ever-zero/git-generic — default-export boot-context wiring (re-audit #7).
 *
 * Proves the PLUGIN DEFAULT EXPORT's `GitProviderRef` factory builds a WORKING `GenericProvider`
 * from the host's typed boot substrate (`ctx.boot = { fs, http, dir }`, PluginContext.boot, FR-002)
 * — NOT the throwing Proxy the floor degraded to before the boot context was wired.
 *
 * The proof is behavioral, not structural: the factory's provider exposes `resolveRef`, which the
 * adapter implements by driving the REAL isomorphic-git data-plane (`dataVersion(ref).hash`). So a
 * passing `resolveRef` against a real local repo means the fs/http the host injected actually flowed
 * through to a working data-plane — a throwing Proxy backend would have thrown on first fs access.
 *
 * Creds-free + offline: the only IO is into an OS tmp dir holding a REAL local git repo we init,
 * commit into, and remove per test. No network, no remote, no host API, no model.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import * as nodeFs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { GitProviderRef } from '@ever-zero/plugin';
import type { GitProvider as PluginGitProvider, PluginContext } from '@ever-zero/plugin';
import * as git from 'isomorphic-git';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import plugin from './index.js';

/** The http client MUST never be touched by a purely-local data-plane op (no network here). */
const failingHttp = {
  request: vi.fn(async () => {
    throw new Error('network IO is forbidden in this test');
  }),
};

/** The least-privilege cache surface a `PluginContext` always carries (unused by the floor). */
const cache = { write: () => undefined };

/** Pull the single `GitProviderRef` provider factory out of the plugin's default export. */
function resolveFactory(): (ctx: PluginContext) => PluginGitProvider {
  const reg = plugin.provides?.find((p) => p.ref === GitProviderRef);
  if (reg === undefined) throw new Error('plugin does not provide GitProviderRef');
  const impl = reg.impl;
  if (typeof impl !== 'function') throw new Error('GitProviderRef impl is not a factory');
  return impl as (ctx: PluginContext) => PluginGitProvider;
}

describe('default export — GitProviderRef factory builds a WORKING provider from ctx.boot (re-audit #7)', () => {
  let dir: string;
  const author = { name: 'ever', email: 'ever@localhost' };

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'gn-default-boot-'));
    // A REAL local repo with one committed fact so the boot-wired data-plane has a ref to resolve.
    await git.init({ fs: nodeFs, dir, defaultBranch: 'main' });
    await nodeFs.promises.writeFile(join(dir, 'note.md'), '# hi\n');
    await git.add({ fs: nodeFs, dir, filepath: 'note.md' });
    await git.commit({ fs: nodeFs, dir, message: 'seed', author });
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('the factory is a function over the plugin context (provider is constructed at boot)', () => {
    const factory = resolveFactory();
    expect(typeof factory).toBe('function');
    // Constructing with a real boot substrate must NOT throw (no throwing-proxy on the happy path).
    const provider = factory({
      cache,
      boot: { dir, fs: nodeFs, http: failingHttp },
    } as unknown as PluginContext);
    expect(provider).toBeDefined();
    expect(typeof provider.resolveRef).toBe('function');
  });

  it('resolveRef RESOLVES a real ref through the boot-injected fs — NOT a throwing proxy', async () => {
    const factory = resolveFactory();
    const provider = factory({
      cache,
      boot: { dir, fs: nodeFs, http: failingHttp },
    } as unknown as PluginContext);

    // The committed HEAD/main is resolvable; the adapter surfaces the real tree-oid-derived hash.
    const hash = await provider.resolveRef!('ever.data', 'main');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);

    // Determinism: the same real ref yields the same hash (proves a real data-plane, not a stub).
    const again = await provider.resolveRef!('ever.data', 'main');
    expect(again).toBe(hash);

    // A different real ref string for the SAME commit (HEAD) resolves to the same tree hash.
    const viaHead = await provider.resolveRef!('ever.data', 'HEAD');
    expect(viaHead).toBe(hash);

    // The local data-plane never reached for the network transport.
    expect(failingHttp.request).not.toHaveBeenCalled();
  });

  it('the boot-wired data-plane reflects a NEW fact (read-through proves real fs writes)', async () => {
    const factory = resolveFactory();
    const provider = factory({
      cache,
      boot: { dir, fs: nodeFs, http: failingHttp },
    } as unknown as PluginContext);

    const before = await provider.resolveRef!('ever.data', 'main');

    // Commit another real fact directly into the same working dir, then re-resolve through the
    // boot-wired provider: the hash changes because the tree changed (FR-008) — only possible if
    // the provider is reading the REAL repo the boot fs points at.
    await nodeFs.promises.writeFile(join(dir, 'more.md'), '# more\n');
    await git.add({ fs: nodeFs, dir, filepath: 'more.md' });
    await git.commit({ fs: nodeFs, dir, message: 'second fact', author });

    const after = await provider.resolveRef!('ever.data', 'main');
    expect(after).not.toBe(before);
  });
});

describe('default export — fallback when the host supplies NO boot substrate (genuine degradation)', () => {
  const cacheOnly = { cache: { write: () => undefined } } as unknown as PluginContext;

  it('still constructs a provider (the floor never fails to load creds-free)', () => {
    const provider = resolveFactory()(cacheOnly);
    expect(provider).toBeDefined();
    expect(typeof provider.resolveRef).toBe('function');
  });

  it('a data-plane call throws an ACTIONABLE error naming ctx.boot — not a silent no-op', async () => {
    const provider = resolveFactory()(cacheOnly);
    // resolveRef drives the data-plane → the unconfigured backend throws the wiring guidance.
    await expect(provider.resolveRef!('ever.data', 'main')).rejects.toThrow(/ctx\.boot|boot substrate/);
  });

  it('an incomplete boot (missing http) degrades to the same actionable fallback, not a crash', async () => {
    // A partial boot object (no http) is NOT a usable substrate — the floor must reject it as
    // unconfigured rather than half-wire a broken data-plane.
    const provider = resolveFactory()({
      cache: { write: () => undefined },
      boot: { dir: '/unused', fs: nodeFs },
    } as unknown as PluginContext);
    await expect(provider.resolveRef!('ever.data', 'main')).rejects.toThrow(/boot substrate/);
  });
});
