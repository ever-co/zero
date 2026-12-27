/**
 * The read-only `ever` manifest for @ever-zero/plugin-ui (contracts/ui-plugin-surface.ts `UiPluginManifest`).
 *
 * The kernel reads this WITHOUT executing the plugin (§73.2) to reason about the capability before
 * install: it contributes the `0 ui` command + console tools + the wterm PTY relay, DEPENDS on
 * `AuthProviderRef` (it provides no provider of its own), and declares its least-privilege `needs`
 * (the workspace fs, github.com, a local PTY process — Principle 9, NFR-003). Secrets (the GitHub
 * token) are referenced by NAME via the auth/secrets provider, never stored in ever.yml (NFR-005).
 *
 * This mirrors the `"ever"` block in package.json so code + manifest cannot drift; the manifest in
 * package.json remains the authoritative, statically-parseable copy.
 */
import type { EverManifest } from '@ever-zero/plugin';

/** The console tools this plugin contributes alongside the `0 ui` command (§40, §72.8). */
export const UI_CONSOLE_TOOLS = ['open-project', 'create-project'] as const;

/** The plugin's package name. */
export const UI_PLUGIN_NAME = '@ever-zero/plugin-ui' as const;

/** The typed `ever` manifest (kept in sync with package.json "ever"). */
export const UI_MANIFEST: EverManifest = {
  name: UI_PLUGIN_NAME,
  // 052-domains FR-018: it PROVIDES the creds-free DEFAULT DomainsProvider (`ever.domains` — the
  // in-memory/local-file store over nodeDnsResolver()); it still DEPENDS on AuthProviderRef
  // (resolved per deployment) and supplies no auth provider.
  // 053-plugin-management FR-028: it ALSO provides the creds-free DEFAULT PluginAdminProvider
  // (`ever.plugin-admin` — the shared @ever-zero/plugin-admin local-filesystem impl).
  provides: ['ever.domains', 'ever.plugin-admin'],
  // CommandPoint contribution (the `0 ui` verb) + the 048 UiSurfacePoint capability (the dashboard
  // COLLECTS `ever.ui-surface` page contributions from other plugins — FR-007) — accumulating
  // extension point ids, reasoned about from the manifest pre-boot.
  contributes: ['ever.command', 'ever.ui-surface'],
  needs: {
    // Read the workspace repo (+ write registry entries) — the only fs scope.
    fs: ['ever-workspace'],
    // Octokit ops with the adapter-supplied token.
    net: ['github.com'],
    // The GitHub token is referenced by NAME only; resolved via the auth/secrets provider.
    secrets: ['GITHUB_TOKEN'],
  },
};
