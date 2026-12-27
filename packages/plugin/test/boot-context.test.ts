/**
 * The typed boot context on PluginContext (`ctx.boot: BootContext`).
 *
 * @ever-zero/plugin exposes an additive, optional `boot?: { fs, http, dir }` on
 * `PluginContext` so a provider factory can build its DEFAULT BACKEND at load —
 * the seam `@ever-zero/git-generic` needs to wire its isomorphic-git data-plane
 * against an explicit fs + http (the same code runs on Node and Deno/edge).
 *
 * These exercise the REAL authoring surface (`definePlugin` + the exported
 * `BootContext`/`PluginContext` types) the way the kernel drives it: a provider
 * factory is invoked with a context carrying a host-injected `boot`, and it reads
 * `dir`/`fs`/`http` off it to construct a backend. The fs/http are fakes — nothing
 * real is touched. Additive: a factory that ignores `boot` still compiles + runs.
 */

import { describe, expect, it, vi } from 'vitest';
import {
  definePlugin,
  GitProviderRef,
  type BootContext,
  type PluginContext,
  type GitProvider,
  type ProviderRef,
} from '../src/index.js';

/**
 * Invoke a plugin's provider factory the way the kernel does: resolve the
 * registration for `ref` and call its `impl(ctx)` with the supplied context.
 * Returns the constructed provider so a test can assert what it built from `boot`.
 */
function resolveWithContext<T>(
  plugin: ReturnType<typeof definePlugin>,
  ref: ProviderRef<T>,
  ctx: PluginContext,
): T {
  const reg = plugin.provides?.find((p) => p.ref.id === ref.id);
  if (reg === undefined) throw new Error(`plugin does not provide ${ref.id}`);
  const impl = reg.impl;
  return (typeof impl === 'function' ? (impl as (c: PluginContext) => T)(ctx) : impl) as T;
}

/** A minimal PluginContext carrying an optional boot substrate (no real cache/IO). */
function makeCtx(boot?: BootContext): PluginContext {
  const ctx: PluginContext = { cache: { write: () => undefined } };
  if (boot !== undefined) ctx.boot = boot;
  return ctx;
}

describe('PluginContext.boot — the typed { fs, http, dir } load-time substrate', () => {
  it('a provider factory reads dir/fs/http off ctx.boot to build its backend', () => {
    const fs = { promises: { readFile: vi.fn(), writeFile: vi.fn() } };
    const http = { request: vi.fn() };
    const boot: BootContext = { dir: '/work/repo', fs, http };

    // The captured backend the factory derives from the boot substrate.
    let backend: { dir: string; fs: unknown; http: unknown } | undefined;

    const plugin = definePlugin({
      name: 'ever-plugin-git-generic',
      provides: [
        {
          ref: GitProviderRef,
          impl: (ctx: PluginContext): GitProvider => {
            // This is exactly what @ever-zero/git-generic's default backend needs:
            // pull fs/http/dir straight off the typed boot context.
            const b = ctx.boot;
            if (b !== undefined) backend = { dir: b.dir, fs: b.fs, http: b.http };
            return { resolveRef: async () => 'deadbeef' };
          },
        },
      ],
    });

    const provider = resolveWithContext(plugin, GitProviderRef, makeCtx(boot));

    // The provider itself constructed (and satisfies the GitProvider shape).
    expect(typeof provider.resolveRef).toBe('function');
    // It built its backend from the SAME fs/http/dir the host injected (by reference).
    expect(backend).toEqual({ dir: '/work/repo', fs, http });
    expect(backend?.fs).toBe(fs);
    expect(backend?.http).toBe(http);
  });

  it('ctx.boot is undefined when the host supplies no substrate (creds-free) — factory degrades', () => {
    let sawBoot: BootContext | undefined = { dir: 'x', fs: 1, http: 2 };
    let degraded = false;

    const plugin = definePlugin({
      name: 'ever-plugin-git-generic',
      provides: [
        {
          ref: GitProviderRef,
          impl: (ctx: PluginContext): GitProvider => {
            sawBoot = ctx.boot;
            if (ctx.boot === undefined) degraded = true; // falls back to unconfigured backend
            return { resolveRef: async () => 'sha' };
          },
        },
      ],
    });

    const provider = resolveWithContext(plugin, GitProviderRef, makeCtx(/* no boot */));

    expect(sawBoot).toBeUndefined();
    expect(degraded).toBe(true);
    expect(typeof provider.resolveRef).toBe('function'); // still constructs
  });

  it('boot is additive: a factory that ignores it still resolves normally', () => {
    const plugin = definePlugin({
      name: 'ever-plugin-ignores-boot',
      provides: [{ ref: GitProviderRef, impl: { resolveRef: async () => 'sha' } }],
    });
    // Pass a boot context anyway; an eager (non-factory) impl is unaffected by it.
    const provider = resolveWithContext(
      plugin,
      GitProviderRef,
      makeCtx({ dir: '/d', fs: {}, http: {} }),
    );
    expect(typeof provider.resolveRef).toBe('function');
  });

  it('BootContext is a structural { dir: string; fs: unknown; http: unknown } shape', () => {
    // Compile-time + runtime: the shape carries exactly these three members.
    const boot: BootContext = { dir: '/repo', fs: { kind: 'memfs' }, http: { kind: 'node' } };
    expect(boot.dir).toBe('/repo');
    expect(boot.fs).toEqual({ kind: 'memfs' });
    expect(boot.http).toEqual({ kind: 'node' });
    expect(Object.keys(boot).sort()).toEqual(['dir', 'fs', 'http']);
  });
});
