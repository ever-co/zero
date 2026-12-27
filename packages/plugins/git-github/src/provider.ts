/**
 * @ever-zero/git-github — `GitHubProvider`: the resolved Git host for the data repo.
 *
 * Two tiers, one object (contract `GitProviderContract`):
 *   - the UNIVERSAL data-plane (clone / pull / readTree / readBlob / branch / commit / push /
 *     dataVersion) delegated to `DataPlane` (isomorphic-git) — works on any remote, edge-safe;
 *   - the CAPABILITY-FLAGGED control-plane (openPullRequest / manageWebhook / verifyWebhook /
 *     reportCheck / manageRelease / createRepo) backed by Octokit, each gated by `assertCapable`.
 *
 * GitHub advertises all five control-plane flags. The provider also satisfies `@ever-zero/plugin`'s
 * minimal structural `GitProvider` (it adds `resolveRef`), so it binds to `GitProviderRef`.
 *
 * Resolution happens ONCE at boot (§75.3): the plugin entry constructs ONE instance with a resolved
 * `GitAuth`; the request path never re-resolves.
 */

import type { GitProvider as PluginGitProvider } from '@ever-zero/plugin';

import { resolveGitHubAuth } from './auth.js';
import type { GitHubAuthRef, SecretResolver } from './auth.js';
import { GITHUB_CAPABILITIES, assertCapable } from './capability.js';
import type {
  Blob,
  CapabilitySet,
  CheckInput,
  CommitInput,
  CommitResult,
  DataVersion,
  GitAuth,
  GitProviderContract,
  PullRequestInput,
  PullRequestRef,
  ReleaseInput,
  ReleaseRef,
  RepoInput,
  RepoRef,
  RepoTree,
  WebhookInput,
  WebhookRef,
} from './contract.js';
import { GitHubControlPlane, makeOctokit, parseRepoSlug } from './control-plane.js';
import type { OctokitExtraOptions } from './control-plane.js';
import { DataPlane } from './data-plane.js';
import type { GitFs } from './data-plane.js';
import type { ConcurrencyPolicy } from './rebase.js';
import { verifyGitHubWebhook } from './webhooks.js';

/** Everything `GitHubProvider` needs, assembled by the plugin entry from resolved config + secrets. */
export interface GitHubProviderOptions {
  /** `owner/repo` slug of the data repo (facts only — §45). */
  readonly repo: string;
  /** The resolved by-reference credential handle (FR-020). */
  readonly auth: GitAuth;
  /** Secrets resolver, for control-plane secret-by-name lookups (e.g. webhook secret). */
  readonly secrets: SecretResolver;
  /** Working directory the data repo is cloned into. */
  readonly dir: string;
  /** Filesystem for isomorphic-git (defaults to node:fs; edge/Deno inject their own). */
  readonly fs?: GitFs;
  /** Default branch. Defaults to 'main'. */
  readonly defaultBranch?: string;
  /**
   * Clone shallowly to this many commits (e.g. `1` for the tip only). Omitted ⇒ a full clone
   * (current behavior). Forwarded to the data-plane.
   */
  readonly cloneDepth?: number;
  /** Restrict clone/pull to the single requested branch. Defaults to `true` (current behavior). */
  readonly singleBranch?: boolean;
  /**
   * Extra Octokit constructor options forwarded verbatim — e.g. `baseUrl` for GitHub Enterprise
   * Server, a custom `userAgent`, or a `request` transport. The resolved token always wins for
   * `auth`. Omitted ⇒ the current public-github behavior.
   */
  readonly octokit?: OctokitExtraOptions;
  /**
   * How `push` resolves a concurrent remote advance (research.md D9). Defaults to `'auto-rebase'`
   * (governance); `'fail-safe'` keeps the legacy refuse-and-re-read. Threaded
   * straight to the data-plane.
   */
  readonly concurrencyPolicy?: ConcurrencyPolicy;
  /** Bound on auto-rebase attempts (default 3); ignored under `'fail-safe'`. */
  readonly maxRebaseRetries?: number;
}

/**
 * The GitHub Git host. `id = 'github'`; `capabilities` = the full control-plane set.
 * Implements the source-layer `GitProviderContract` and the `@ever-zero/plugin` `GitProvider` shape.
 */
export class GitHubProvider implements GitProviderContract, PluginGitProvider {
  readonly id = 'github';
  readonly capabilities: CapabilitySet = GITHUB_CAPABILITIES;

  readonly #data: DataPlane;
  readonly #control: GitHubControlPlane;
  readonly #auth: GitAuth;
  readonly #repo: string;

  constructor(opts: GitHubProviderOptions) {
    // Fail fast on a malformed slug at boot (§75.3) rather than on the first control-plane call.
    parseRepoSlug(opts.repo);
    this.#auth = opts.auth;
    this.#repo = opts.repo;
    this.#data = new DataPlane({
      auth: opts.auth,
      dir: opts.dir,
      ...(opts.fs !== undefined ? { fs: opts.fs } : {}),
      ...(opts.defaultBranch !== undefined ? { defaultBranch: opts.defaultBranch } : {}),
      ...(opts.cloneDepth !== undefined ? { cloneDepth: opts.cloneDepth } : {}),
      ...(opts.singleBranch !== undefined ? { singleBranch: opts.singleBranch } : {}),
      ...(opts.concurrencyPolicy !== undefined ? { concurrencyPolicy: opts.concurrencyPolicy } : {}),
      ...(opts.maxRebaseRetries !== undefined ? { maxRebaseRetries: opts.maxRebaseRetries } : {}),
    });
    this.#control = new GitHubControlPlane({
      repo: opts.repo,
      octokit: makeOctokit(opts.auth.token(), opts.octokit),
      secret: (name) => opts.secrets.get(name),
    });
  }

  // ── data-plane (FR-002) — delegated to the universal isomorphic-git plane ──

  clone(url: string, ref?: string): Promise<void> {
    return this.#data.clone(url, ref);
  }
  pull(ref?: string): Promise<void> {
    return this.#data.pull(ref);
  }
  readTree(ref: string, path?: string): Promise<RepoTree> {
    return this.#data.readTree(ref, path);
  }
  readBlob(ref: string, path: string): Promise<Blob> {
    return this.#data.readBlob(ref, path);
  }
  branch(name: string, from?: string): Promise<void> {
    return this.#data.branch(name, from);
  }
  commit(input: CommitInput): Promise<CommitResult> {
    return this.#data.commit(input);
  }
  /**
   * Push `branch` (or the default). On a non-fast-forward (the remote advanced since the read)
   * the behavior follows the data-plane's `concurrencyPolicy` — `'auto-rebase'` by default
   * (governance): replay Ever Zero's commit onto the new remote head and retry,
   * bounded. A REAL content conflict never force-pushes; it surfaces `PushConflict`. The optional
   * `opts.force` is an additive escape hatch (default: a safe non-force push) — use sparingly, a
   * force push is not reviewable (Principle 10) and skips the concurrency handling.
   */
  push(branch?: string, opts?: { force?: boolean }): Promise<void> {
    return this.#data.push(branch, opts);
  }
  dataVersion(ref: string): Promise<DataVersion> {
    return this.#data.dataVersion(ref);
  }

  /** `@ever-zero/plugin` `GitProvider` shape: resolve a ref to a commit sha (the dataVersion hash). */
  async resolveRef(_repo: string, ref: string): Promise<string> {
    const version = await this.#data.dataVersion(ref);
    return version.hash;
  }

  // ── control-plane (FR-003/FR-005) — each gated by assertCapable; GitHub has all five ──

  openPullRequest(input: PullRequestInput): Promise<PullRequestRef> {
    assertCapable(this.capabilities, 'pr', this.id);
    return this.#control.openPullRequest(input);
  }
  manageWebhook(input: WebhookInput): Promise<WebhookRef> {
    assertCapable(this.capabilities, 'webhooks', this.id);
    return this.#control.manageWebhook(input);
  }
  /** Verify a webhook signature before acting; `false` ⇒ reject (FR-010, NFR-008). */
  verifyWebhook(headers: Record<string, string>, body: Uint8Array): boolean {
    assertCapable(this.capabilities, 'webhooks', this.id);
    return verifyGitHubWebhook(headers, body, this.#auth.webhookSecret());
  }
  reportCheck(input: CheckInput): Promise<void> {
    assertCapable(this.capabilities, 'checks', this.id);
    return this.#control.reportCheck(input);
  }
  manageRelease(input: ReleaseInput): Promise<ReleaseRef> {
    assertCapable(this.capabilities, 'releases', this.id);
    return this.#control.manageRelease(input);
  }
  createRepo(input: RepoInput): Promise<RepoRef> {
    assertCapable(this.capabilities, 'repo:create', this.id);
    return this.#control.createRepo(input);
  }

  /** The `owner/repo` slug this provider reads/writes (facts only — §45). */
  get repoSlug(): string {
    return this.#repo;
  }
}

/**
 * Factory mirroring Appendix J Listing 22: `(ctx) => new GitHubProvider(ctx.auth)`.
 * Resolves the by-reference auth from config + secrets, then constructs the provider once (§75.3).
 */
export function createGitHubProvider(opts: {
  config: {
    repo: string;
    tokenEnv?: string;
    webhookSecretEnv?: string;
    defaultBranch?: string;
    /** isomorphic-git HTTPS basic-auth username (convention: 'x-access-token'). */
    httpsUsername?: string;
    /** Shallow-clone depth; omitted ⇒ a full clone (current behavior). */
    cloneDepth?: number;
    /** Restrict clone/pull to the single branch; defaults to `true` (current behavior). */
    singleBranch?: boolean;
    /** Extra Octokit options (e.g. `baseUrl` for GitHub Enterprise). */
    octokit?: OctokitExtraOptions;
    /** Concurrency policy on a non-fast-forward push (default `'auto-rebase'`). */
    concurrencyPolicy?: ConcurrencyPolicy;
    /** Bound on auto-rebase attempts (default 3); ignored under `'fail-safe'`. */
    maxRebaseRetries?: number;
  };
  secrets: SecretResolver;
  dir: string;
  fs?: GitFs;
}): GitHubProvider {
  const authRef: GitHubAuthRef = {
    tokenEnv: opts.config.tokenEnv ?? 'GITHUB_TOKEN',
    ...(opts.config.webhookSecretEnv !== undefined
      ? { webhookSecretEnv: opts.config.webhookSecretEnv }
      : { webhookSecretEnv: 'GITHUB_WEBHOOK_SECRET' }),
    ...(opts.config.httpsUsername !== undefined
      ? { httpsUsername: opts.config.httpsUsername }
      : {}),
  };
  const auth = resolveGitHubAuth(authRef, opts.secrets);
  return new GitHubProvider({
    repo: opts.config.repo,
    auth,
    secrets: opts.secrets,
    dir: opts.dir,
    ...(opts.fs !== undefined ? { fs: opts.fs } : {}),
    ...(opts.config.defaultBranch !== undefined
      ? { defaultBranch: opts.config.defaultBranch }
      : {}),
    ...(opts.config.cloneDepth !== undefined ? { cloneDepth: opts.config.cloneDepth } : {}),
    ...(opts.config.singleBranch !== undefined ? { singleBranch: opts.config.singleBranch } : {}),
    ...(opts.config.octokit !== undefined ? { octokit: opts.config.octokit } : {}),
    ...(opts.config.concurrencyPolicy !== undefined
      ? { concurrencyPolicy: opts.config.concurrencyPolicy }
      : {}),
    ...(opts.config.maxRebaseRetries !== undefined
      ? { maxRebaseRetries: opts.config.maxRebaseRetries }
      : {}),
  });
}
