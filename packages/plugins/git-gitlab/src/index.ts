/**
 * @ever-zero/git-gitlab — a GitProvider for GitLab: `isomorphic-git` for the universal data plane,
 * Gitbeaker (`@gitbeaker/rest`) for the control plane. The swap-proof SECOND provider (M3 proof):
 * `openPullRequest` opens a GitLab merge request while exposing the same operation as GitHub, so
 * `git: github` → `git: gitlab` is a one-line ever.yml change with no other code change (FR-019).
 *
 * See Ever_Framework_Design.pdf §35, §72.1, Appendix J Listing 22 and docs/specs/008-git-providers/.
 */

import { definePlugin, GitProviderRef } from '@ever-zero/plugin';
import type { GitProvider as KernelGitProvider, PluginContext } from '@ever-zero/plugin';

import { createGitLabAuth, envSecrets } from './auth.js';
import type { GitLabAuthRef, SecretsProvider } from './auth.js';
import { DEFAULT_GITLAB_HOST } from './control-plane.js';
import { GitLabProvider } from './provider.js';

/**
 * The host-supplied GitLab boot substrate (`PluginContext.boot`, FR-002) — the resolved ever.yml
 * coordinates the kernel threads into the provider at boot, mirroring git-generic's `ctx.boot`
 * convention (its `{ fs, http, dir }`; ours is the GitLab `{ projectId, host, dir, url, ... }`).
 *
 * Restated structurally here because `@ever-zero/plugin` types `PluginContext.boot` as opaque (CON-001:
 * the kernel carries no host-specific vendor shape, so the consuming plugin narrows it). Declaring
 * it locally also keeps this package compiling against a `@ever-zero/plugin` whose published `.d.ts` has
 * not yet been rebuilt to expose `boot`; the runtime value is the same substrate the kernel injects.
 *
 * Only `projectId` is required (the control-plane needs it). `host`/`dir`/`url`/the by-reference
 * secret names default sensibly when omitted, so a minimal `{ projectId }` already wires a working
 * provider — and an absent boot substrate degrades to the per-repo fallback below (never a crash).
 */
export interface GitLabBootSubstrate {
  /** Numeric id or 'group/project' path of the data repo on GitLab (control-plane coordinate). */
  readonly projectId: string | number;
  /** GitLab base URL for the control-plane API. Default: 'https://gitlab.com'. */
  readonly host?: string;
  /** Local working directory the repo is cloned into. Default: derived from `projectId`. */
  readonly dir?: string;
  /** Remote URL of the data repo. Default: derived from `host` + `projectId` (HTTPS). */
  readonly url?: string;
  /** Default branch when a ref/branch is omitted. Default: 'main'. */
  readonly defaultBranch?: string;
  /** Name of the secret holding the GitLab access token. Default: 'GITLAB_TOKEN' (FR-020). */
  readonly tokenEnv?: string;
  /** Name of the secret holding the webhook signing token (the `x-gitlab-token` value). */
  readonly webhookSecretEnv?: string;
  /** HTTPS basic-auth username for the data-plane. Default: 'oauth2' (GitLab PAT/project token). */
  readonly username?: string;
}

/** True when `boot` is a usable GitLab substrate (the host threaded at least a `projectId`). */
function isGitLabBootSubstrate(boot: unknown): boot is GitLabBootSubstrate {
  if (boot === null || typeof boot !== 'object') return false;
  const b = boot as Partial<GitLabBootSubstrate>;
  return typeof b.projectId === 'string' || typeof b.projectId === 'number';
}

/** Stable, filesystem-safe working dir derived from a project id when the host omits `dir`. */
function dirFromProjectId(projectId: string | number): string {
  return `.ever/repos/${String(projectId).replace(/[^a-zA-Z0-9_.-]/g, '_')}`;
}

/** Derive the HTTPS clone URL from a project id (a path like 'group/project') and the host. */
function urlFromProjectId(projectId: string | number, host: string): string {
  const id = String(projectId);
  if (id.startsWith('http') || id.includes('@')) return id; // already a full remote
  const origin = host.replace(/\/+$/, '');
  return `${origin}/${id}.git`;
}

/**
 * The by-reference auth-config names, sourced from the boot substrate when present (FR-020). Only
 * NAMES flow here — never secret values (those are resolved lazily through the secrets provider).
 */
function authRefFromBoot(boot?: GitLabBootSubstrate): GitLabAuthRef {
  return {
    tokenEnv: boot?.tokenEnv ?? 'GITLAB_TOKEN',
    ...(boot?.webhookSecretEnv ? { webhookSecretEnv: boot.webhookSecretEnv } : {}),
    ...(boot?.username ? { username: boot.username } : {}),
  };
}

/**
 * Adapter to the kernel-facing `GitProvider` surface (`@ever-zero/plugin`).
 *
 * Today that surface is a minimal placeholder (only an optional `resolveRef`); the rich
 * source-layer contract — clone/commit/push/control-plane — lives in `./contract.ts` (vendored
 * from docs/specs/008-git-providers/contracts/git-provider.ts) and is implemented by `GitLabProvider`.
 * We register a thin object that satisfies the kernel surface and delegates `resolveRef` to the
 * data-plane. The full provider is reachable via the named exports for callers that need it.
 *
 * TODO(M0 — token-target promotion, still deferred): the SHARED source-layer SHAPES now live
 * canonically in `@ever-zero/core/git` (re-exported via `./contract.ts`), but the `GitProviderRef` token
 * still targets the LOOSE placeholder `GitProvider { resolveRef? }`. Once that token target is widened
 * to the full source-layer contract, register `GitLabProvider` directly and drop this adapter — the
 * impl shape does not change, only the token's target type. Separate from the (now-landed) relocation.
 *
 * Config-driven wiring (B13): the repo coordinates (`projectId`/`host`/`dir`/`url`) now flow from
 * the resolved ever.yml through the typed `ctx.boot` substrate (PluginContext.boot, FR-002),
 * mirroring git-generic's `buildFromContext` pattern. When the host threads a `{ projectId, ... }`
 * substrate the factory builds ONE provider wired to those coordinates at boot (§75.3); absent it,
 * the factory degrades to the prior per-repo behavior (the `repo` argument supplies the coordinates
 * lazily) so the floor still resolves refs creds-free without any ever.yml wiring.
 */
function gitlabKernelProvider(ctx: PluginContext): KernelGitProvider {
  // The secrets provider stays the ambient `process.env`-backed one (the kernel injects a richer
  // one later); only NAMES (tokenEnv/webhookSecretEnv) are config-driven, never the secret values.
  const loose = ctx as PluginContext & {
    /** The typed GitLab boot substrate the host threads on (PluginContext.boot, FR-002). */
    boot?: GitLabBootSubstrate;
    /** A kernel-injected secrets provider, when present (defaults to ambient env, FR-020). */
    secrets?: SecretsProvider;
  };
  const secrets: SecretsProvider = loose.secrets ?? envSecrets;
  const boot = isGitLabBootSubstrate(loose.boot) ? loose.boot : undefined;
  const auth = createGitLabAuth(authRefFromBoot(boot), secrets);

  // Config-driven path: a single provider built from the resolved ever.yml coordinates at boot.
  if (boot) {
    const host = boot.host ?? DEFAULT_GITLAB_HOST;
    const provider = new GitLabProvider({
      auth,
      url: boot.url ?? urlFromProjectId(boot.projectId, host),
      dir: boot.dir ?? dirFromProjectId(boot.projectId),
      host,
      projectId: boot.projectId,
      ...(boot.defaultBranch ? { defaultBranch: boot.defaultBranch } : {}),
    });
    return {
      async resolveRef(_repo: string, ref: string): Promise<string> {
        // Coordinates are fixed by config; the `repo` argument is advisory here (FR-019).
        const dv = await provider.dataVersion(ref);
        return dv.hash;
      },
    };
  }

  // Fallback path (no boot substrate): derive coordinates per-`repo`, lazily — the prior behavior.
  // Kept so the floor resolves refs creds-free even when no ever.yml coordinates were threaded.
  let provider: GitLabProvider | undefined;
  const ensure = (repo: string): GitLabProvider => {
    if (!provider) {
      provider = new GitLabProvider({
        auth,
        url: repo.startsWith('http') || repo.includes('@') ? repo : `https://gitlab.com/${repo}.git`,
        dir: dirFromProjectId(repo),
        projectId: repo,
      });
    }
    return provider;
  };

  return {
    async resolveRef(repo: string, ref: string): Promise<string> {
      // Resolve a ref to a commit sha via the data-plane's dataVersion seam.
      const dv = await ensure(repo).dataVersion(ref);
      return dv.hash;
    },
  };
}

/**
 * The plugin. Provides the GitLab `GitProvider` under the `ever.git` token. Exactly one
 * GitProvider wins per environment (FR-018); selection is `git: gitlab` in ever.yml.
 */
export default definePlugin({
  name: '@ever-zero/git-gitlab',
  provides: [
    {
      ref: GitProviderRef,
      impl: (ctx: PluginContext) => gitlabKernelProvider(ctx),
      lifetime: 'singleton', // resolved once at boot (§75.3)
    },
  ],
});

// ── Public named exports (the full source-layer surface, for direct use + tests) ────────────────

export { GitLabProvider, createGitLabProvider } from './provider.js';
export type { GitLabProviderOptions } from './provider.js';
export { GitLabControlPlane, toGitLabState, DEFAULT_GITLAB_HOST } from './control-plane.js';
export type { ControlPlaneConfig, GitLabCommitState, SecretLookup } from './control-plane.js';
export {
  IsomorphicDataPlane,
  assertFactsOnly,
  isCodePath,
  DEFAULT_GITLAB_AUTHOR,
} from './data-plane.js';
export type { DataPlaneConfig } from './data-plane.js';
export {
  isRealMergeConflict,
  DEFAULT_CONCURRENCY_POLICY,
  DEFAULT_REBASE_RETRIES,
} from './rebase.js';
export type { ConcurrencyPolicy } from './rebase.js';
export { verifyGitLabWebhook, GITLAB_TOKEN_HEADER } from './webhooks.js';
export { createGitLabAuth, envSecrets } from './auth.js';
export type { GitLabAuthRef, SecretsProvider } from './auth.js';
export { capabilitySet, hasCapability, requireCapability } from './capability.js';
export { dataVersionFromTreeOid } from './data-version.js';
export { UnsupportedCapability, MissingSecret } from './errors.js';

export type {
  Blob,
  Capability,
  CapabilitySet,
  CheckInput,
  CommitInput,
  CommitResult,
  DataVersion,
  GitAuth,
  GitProviderContract,
  GitProviderFactory,
  PullRequestInput,
  PullRequestRef,
  ReleaseInput,
  ReleaseRef,
  RepoInput,
  RepoRef,
  RepoTree,
  TreeEntry,
  WebhookInput,
  WebhookRef,
} from './contract.js';

/** Package version marker (pre-alpha; parity with sibling @ever-zero/* packages). */
export const VERSION = '0.0.0';
