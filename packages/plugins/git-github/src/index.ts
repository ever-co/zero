/**
 * @ever-zero/git-github — a GitProvider (and a read-only DataSource) for GitHub.
 *
 * Data plane: isomorphic-git (pure-JS, edge/serverless-safe — the universal floor).
 * Control plane: Octokit (@octokit/rest) — PR / webhooks / checks / releases / repo:create.
 * Selected declaratively by `git: github` in ever.yml; swapping host is a one-line change
 * (FR-019, Appendix J Listing 22). Facts only — never code (Constitution Principle 1).
 *
 * See Ever_Framework_Design.pdf §35, §72.1, Appendix J · docs/specs/008-git-providers/.
 */

import { GitProviderRef, definePlugin } from '@ever-zero/plugin';
import type { GitProvider as PluginGitProvider, PluginContext } from '@ever-zero/plugin';

import type { SecretResolver } from './auth.js';
import { GitHubProvider, createGitHubProvider } from './provider.js';
import type { GitHubProviderOptions } from './provider.js';

/**
 * Config block read from `ever.yml`'s `github:` section (names only; secrets are by reference,
 * FR-020). This is the shape the kernel passes when it wires the provider at boot.
 */
export interface GitHubConfig {
  /** `owner/repo` slug of the data repo (facts only — §45). */
  repo: string;
  /** Secret NAME for the host token. Defaults to 'GITHUB_TOKEN'. */
  tokenEnv?: string;
  /** Secret NAME for the webhook signing secret. Defaults to 'GITHUB_WEBHOOK_SECRET'. */
  webhookSecretEnv?: string;
  /** Default branch. Defaults to 'main'. */
  defaultBranch?: string;
  /** Working directory the data repo is cloned into. */
  dir?: string;
}

/**
 * The wiring the kernel injects at boot so the provider factory can resolve auth by reference and
 * pick a working dir. Set via {@link configureGitHub} (the kernel's selection step calls this once,
 * §75.3) before the registry resolves `GitProviderRef`.
 */
export interface GitHubWiring {
  readonly config: GitHubConfig;
  readonly secrets: SecretResolver;
  /** Filesystem for isomorphic-git (edge/Deno inject their own; defaults to node:fs). */
  readonly fs?: GitHubProviderOptions['fs'];
}

// Module-scoped wiring, set once by the kernel's selection step (resolution is once-at-boot, §75.3).
let wiring: GitHubWiring | undefined;

/**
 * Wire the GitHub provider with the resolved `ever.yml` config + a secrets resolver. The kernel
 * calls this once during selection, before the registry resolves `GitProviderRef`. Tests call it
 * with a fake secrets resolver. Idempotent: the last call wins.
 */
export function configureGitHub(next: GitHubWiring): void {
  wiring = next;
}

/**
 * Build the `GitHubProvider` from the wiring set by {@link configureGitHub}. Throws an actionable
 * error if the kernel never wired config — there is NO unauthenticated fallback (FR-020).
 */
export function buildGitHubProvider(): GitHubProvider {
  if (!wiring) {
    throw new Error(
      "@ever-zero/git-github is not configured: call configureGitHub({ config, secrets }) during " +
        'kernel selection before resolving GitProviderRef (FR-018, §75.3). No fallback is applied.',
    );
  }
  const dir = wiring.config.dir ?? '.ever/data-repo';
  return createGitHubProvider({
    config: wiring.config,
    secrets: wiring.secrets,
    dir,
    ...(wiring.fs !== undefined ? { fs: wiring.fs } : {}),
  });
}

/**
 * The plugin. Provides ONE winner for `GitProviderRef` (ever.git, §32). The `impl` is a factory
 * over the (least-privilege) plugin context — it builds the provider from the wiring the kernel
 * set during selection. `GitHubProvider` satisfies `@ever-zero/plugin`'s structural `GitProvider`
 * (it adds `resolveRef`), so the registration is type-checked against the token (FR-002).
 */
export default definePlugin({
  name: '@ever-zero/git-github',
  provides: [
    {
      ref: GitProviderRef,
      impl: (_ctx: PluginContext): PluginGitProvider => buildGitHubProvider(),
      lifetime: 'singleton',
    },
  ],
});

// ─────────────────────────────── public surface (named exports) ───────────────────────────────

export { GitHubProvider, createGitHubProvider } from './provider.js';
export type { GitHubProviderOptions } from './provider.js';
export { GitHubDataSource } from './data-source.js';
export type { GitHubDataSourceOptions, RepoReader } from './data-source.js';
export {
  DataPlane,
  DEFAULT_DATA_PLANE_AUTHOR,
  normalizeRepoPath,
  isCodePath,
  assertFactsOnly,
} from './data-plane.js';
export type { DataPlaneOptions, GitFs } from './data-plane.js';
export {
  isRealMergeConflict,
  DEFAULT_CONCURRENCY_POLICY,
  DEFAULT_REBASE_RETRIES,
} from './rebase.js';
export type { ConcurrencyPolicy } from './rebase.js';
export { GitHubControlPlane, makeOctokit, parseRepoSlug } from './control-plane.js';
export type {
  ControlPlaneOptions,
  SecretLookup,
  RepoCoordinates,
  OctokitExtraOptions,
} from './control-plane.js';
export {
  verifyGitHubWebhook,
  GITHUB_SIGNATURE_HEADER,
  GITHUB_SIGNATURE_SCHEME,
} from './webhooks.js';
export { resolveGitHubAuth } from './auth.js';
export type { GitHubAuthRef, SecretResolver } from './auth.js';
export {
  GITHUB_CAPABILITIES,
  capabilitySet,
  assertCapable,
} from './capability.js';
export { dataVersionFromOid, toCoreDataVersion } from './data-version.js';
export { UnsupportedCapability, MissingSecret, PushConflict, FactsOnlyViolation } from './errors.js';

// Re-export the source-layer contract types this adapter implements, so consumers and tests can
// import the exact shapes from the package. The shared shapes are now owned by @ever-zero/git-core and
// re-exported through ./contract.js (M3: realized); the GitHub-only DataSource types stay local.
export type {
  Capability,
  CapabilitySet,
  DataVersion,
  TreeEntry,
  RepoTree,
  Blob,
  CommitInput,
  CommitResult,
  GitAuth,
  PullRequestInput,
  PullRequestRef,
  WebhookInput,
  WebhookRef,
  CheckInput,
  ReleaseInput,
  ReleaseRef,
  RepoInput,
  RepoRef,
  GitProviderContract,
  DataSourceOperation,
  QueryRequest,
  Provenance,
  QueryResult,
  ImportOptions,
  ImportedFile,
  ImportResult,
  UpstreamEvent,
  DataSourceContract,
} from './contract.js';
