import { describe, expect, it, vi } from 'vitest';

import { CommandPoint, UiSurfacePoint } from '@ever-zero/plugin';
import type { CommandContribution, ExtensionPoint, Registrar } from '@ever-zero/plugin';

import uiPlugin, { uiCommandContribution, authAdapterFromContext } from '../src/plugin.js';
import { domainsSurfaceContribution } from '../src/surface/domains-page.js';
import { pluginsSurfaceContribution } from '../src/surface/plugins-page.js';
import { secretsSurfaceContribution } from '../src/render/secrets-page.js';
import { sandboxSurfaceContribution } from '../src/render/sandbox-page.js';
import { everAuthAdapterFrom } from '../src/auth/tokens.js';
import { AuthError, isAuthError } from '../src/auth/contract.js';
import { UI_MANIFEST, UI_PLUGIN_NAME, UI_CONSOLE_TOOLS } from '../src/manifest.js';

describe('plugin manifest (kernel reads it WITHOUT executing the plugin — NFR-003)', () => {
  it('declares least-privilege needs, provides no auth provider, and contributes the command', () => {
    expect(UI_MANIFEST.name).toBe(UI_PLUGIN_NAME);
    expect(UI_MANIFEST.name).toBe('@ever-zero/plugin-ui');
    // It DEPENDS on AuthProviderRef — it never provides an auth provider of its own (FR-012/NFR-004).
    // 052-domains FR-018 (additive): the creds-free default DomainsProvider.
    // 053-plugin-management FR-028 (additive): the creds-free default PluginAdminProvider.
    expect(UI_MANIFEST.provides).toEqual(['ever.domains', 'ever.plugin-admin']);
    expect(UI_MANIFEST.provides).not.toContain('ever.auth');
    expect(UI_MANIFEST.contributes).toContain('ever.command');
    // Least-privilege resource needs.
    expect(UI_MANIFEST.needs?.fs).toContain('ever-workspace');
    expect(UI_MANIFEST.needs?.net).toContain('github.com');
    // The GitHub token is referenced BY NAME, never stored (NFR-005).
    expect(UI_MANIFEST.needs?.secrets).toContain('GITHUB_TOKEN');
    expect(UI_CONSOLE_TOOLS).toContain('open-project');
  });
});

describe('plugin registration (FR-015/FR-016 — contributes the 0 ui command, no core edit)', () => {
  it('adds the ui command onto CommandPoint + the 049 deployments, 052 domains, 051 secrets, 053 plugins and 054 sandbox pages onto UiSurfacePoint — and nothing else', () => {
    const added: Array<{ point: ExtensionPoint<unknown>; item: unknown }> = [];
    const reg: Registrar = {
      get: <T>(point: ExtensionPoint<T>) => ({
        add: (item: T) => added.push({ point: point as ExtensionPoint<unknown>, item }),
      }),
    };

    expect(uiPlugin.name).toBe('@ever-zero/plugin-ui');
    uiPlugin.register?.(reg);

    // Exactly SIX contributions: the `0 ui` verb (048 FR-015/FR-016) + the Deployments pages
    // (049 FR-014/I7) + the Domains pages (052 FR-019) + the "Ever Zero Secrets" page (051 FR-019) +
    // the "Plugins" pages (053 FR-027) + the "Sandbox" page (054 FR-014) — each CONTRIBUTED
    // through `UiSurfacePoint`, never a serve.ts router edit.
    expect(added).toHaveLength(6);
    const commandAdds = added.filter((a) => a.point.id === CommandPoint.id);
    expect(commandAdds).toHaveLength(1);
    const contribution = commandAdds[0]!.item as CommandContribution;
    expect(contribution.name).toBe('ui');
    expect(contribution).toBe(uiCommandContribution);

    const surfaceAdds = added.filter((a) => a.point.id === 'ever.ui-surface');
    expect(surfaceAdds).toHaveLength(5);
    const surfaces = surfaceAdds.map((a) => a.item as { plugin: string; pages: { id: string }[] });
    const deployments = surfaces.find((s) => s.pages.some((p) => p.id === 'deployments'));
    expect(deployments).toBeDefined();
    expect(deployments!.plugin).toBe('@ever-zero/plugin-ui');
    expect(deployments!.pages.map((p) => p.id)).toEqual(['deployments', 'deployment-detail']);
    expect(surfaceAdds.map((a) => a.item)).toContain(domainsSurfaceContribution);
    // 051: the "Ever Zero Secrets" page rides the same point (FR-019).
    expect(surfaceAdds.map((a) => a.item)).toContain(secretsSurfaceContribution);
    // 053: the "Plugins" list + detail pages ride the same point (FR-027).
    expect(surfaceAdds.map((a) => a.item)).toContain(pluginsSurfaceContribution);
    // 054: the "Sandbox" page rides the same point (FR-014).
    expect(surfaceAdds.map((a) => a.item)).toContain(sandboxSurfaceContribution);
  });
});

describe('auth adapter wiring (vendor-free, fails CLOSED — FR-012/NFR-005)', () => {
  it('adapts a provider that exposes identity + token', async () => {
    const adapter = everAuthAdapterFrom({
      getCurrentUser: async () => ({ id: 'u1', handle: 'jane' }),
      getGitHubToken: async () => 'ghp_real',
    });
    expect(await adapter.getCurrentUser()).toEqual({ id: 'u1', handle: 'jane' });
    expect(await adapter.getGitHubToken()).toBe('ghp_real');
  });

  it('fails closed when the resolved provider cannot supply a token', async () => {
    const adapter = everAuthAdapterFrom(undefined);
    expect(await adapter.getCurrentUser()).toBeNull(); // no identity, returned (not thrown)
    await expect(adapter.getGitHubToken()).rejects.toSatisfy(
      (e) => isAuthError(e) && e.reason === 'token-unavailable',
    );
  });

  it('rejects an empty token from a misbehaving provider', async () => {
    const adapter = everAuthAdapterFrom({ getGitHubToken: async () => '' });
    await expect(adapter.getGitHubToken()).rejects.toBeInstanceOf(AuthError);
  });

  it('authAdapterFromContext passes through an already-EverAuthAdapter-shaped context', async () => {
    const passthrough = authAdapterFromContext({
      auth: {
        getCurrentUser: async () => ({ id: 'x' }),
        getGitHubToken: async () => 'ghp_ctx',
      },
    } as Parameters<typeof authAdapterFromContext>[0]);
    expect(await passthrough.getGitHubToken()).toBe('ghp_ctx');
  });

  it('uiCommandContribution.run resolves the workspace through the runtime context', async () => {
    // A non-workspace path makes run() reject distinctly without opening any real server.
    const ctx = {
      args: { path: '/definitely/not/a/ever/workspace/zzz', noOpen: true },
      auth: { getCurrentUser: async () => null, getGitHubToken: async () => { throw new Error('x'); } },
    };
    await expect((uiCommandContribution.run as (c: unknown) => Promise<unknown>)(ctx)).rejects.toBeTruthy();
  });
});
