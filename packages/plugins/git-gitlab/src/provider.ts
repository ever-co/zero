/**
 * `GitLabProvider` (Appendix J Listing 22) — the swap-proof second GitProvider (M3 proof).
 *
 * Composition: the universal pure-JS data-plane (`IsomorphicDataPlane`, works on ANY remote) +
 * the Gitbeaker control-plane (MR-as-PR, webhooks, checks). `capabilities = { pr, webhooks,
 * checks }`. Every control-plane method is gated by `requireCapability`, so an op whose flag is
 * absent refuses with `UnsupportedCapability` — never a silent no-op (FR-005, defense in depth).
 *
 * Selected declaratively by `git: gitlab` in ever.yml — swapping github → gitlab requires no code
 * change anywhere else (FR-019). Callers invoke `openPullRequest` identically on both hosts; only
 * the returned `kind` differs ('merge-request' here) and callers MUST NOT branch on it (FR-007).
 */

import type {
  Blob,
  Capability,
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
import { capabilitySet, requireCapability } from './capability.js';
import { GitLabControlPlane, DEFAULT_GITLAB_HOST } from './control-plane.js';
import { IsomorphicDataPlane } from './data-plane.js';
import type { ConcurrencyPolicy } from './rebase.js';
import { verifyGitLabWebhook } from './webhooks.js';

/** Construction options for a `GitLabProvider` (resolved once at boot, §75.3). */
export interface GitLabProviderOptions {
  /** Resolved by-reference credential (FR-020). */
  readonly auth: GitAuth;
  /** The remote URL of the data repo (HTTPS preferred for the pure-JS http client). */
  readonly url: string;
  /** Local working directory the repo is cloned into. */
  readonly dir: string;
  /** GitLab base URL for the control-plane API. Default: 'https://gitlab.com'. */
  readonly host?: string;
  /** Numeric id or 'group/project' path of the data repo on GitLab (for control-plane ops). */
  readonly projectId: string | number;
  /** Default branch when a ref/branch is omitted. Default: 'main'. */
  readonly defaultBranch?: string;
  /**
   * Author identity for `pull`'s internal merge step. Defaults to `ever <ever@local>`. Facts
   * commits always carry the caller-supplied author from `CommitInput`.
   */
  readonly author?: { readonly name: string; readonly email: string };
  /**
   * How `push` resolves a concurrent remote advance (research.md D9). Defaults to `'auto-rebase'`
   * (governance); `'fail-safe'` keeps the legacy refuse-and-re-read. Threaded
   * straight to the data-plane.
   */
  readonly concurrencyPolicy?: ConcurrencyPolicy;
  /** Bound on auto-rebase attempts (default 3); ignored under `'fail-safe'`. */
  readonly maxRebaseRetries?: number;
}

const HOST_ID = 'gitlab';

export class GitLabProvider implements GitProviderContract {
  readonly id = HOST_ID;
  /** GitLab MVP control-plane set (§72.1 git-gitlab row): MR-as-PR, webhooks, checks. */
  readonly capabilities: CapabilitySet = capabilitySet('pr', 'webhooks', 'checks');

  readonly #auth: GitAuth;
  readonly #data: IsomorphicDataPlane;
  readonly #control: GitLabControlPlane;

  constructor(opts: GitLabProviderOptions) {
    this.#auth = opts.auth;
    this.#data = new IsomorphicDataPlane({
      dir: opts.dir,
      url: opts.url,
      auth: opts.auth,
      ...(opts.defaultBranch ? { defaultBranch: opts.defaultBranch } : {}),
      ...(opts.author ? { author: opts.author } : {}),
      ...(opts.concurrencyPolicy ? { concurrencyPolicy: opts.concurrencyPolicy } : {}),
      ...(opts.maxRebaseRetries !== undefined ? { maxRebaseRetries: opts.maxRebaseRetries } : {}),
    });
    this.#control = new GitLabControlPlane({
      host: opts.host ?? DEFAULT_GITLAB_HOST,
      projectId: opts.projectId,
      token: () => this.#auth.token(),
      // Thread the WEBHOOK signing secret (not the access token) into hook registration, so the
      // `x-gitlab-token` GitLab will echo back matches what `verifyWebhook` checks (FR-010). The
      // by-reference name lives in the resolved GitAuth, so the lookup ignores `secretEnv` and
      // yields `webhookSecret()`; an unresolved secret surfaces as `undefined` → MissingSecret.
      secret: () => {
        try {
          return this.#auth.webhookSecret();
        } catch {
          return undefined;
        }
      },
    });
  }

  // ── data-plane (universal; delegates to isomorphic-git) ──────────────────────────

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
   * Push `branch` (or the default). On a non-fast-forward (the remote advanced since the read, D9)
   * the behavior follows the data-plane's `concurrencyPolicy` — `'auto-rebase'` by default
   * (governance): replay Ever Zero's commit onto the new remote head and retry,
   * bounded. A REAL content conflict never force-pushes; it surfaces the conflict error. The optional
   * `opts.force` is an additive escape hatch (default: a safe non-force push) — use sparingly, a
   * force push is not reviewable (Principle 10) and skips the concurrency handling.
   */
  push(branch?: string, opts?: { force?: boolean }): Promise<void> {
    return this.#data.push(branch, opts);
  }
  dataVersion(ref: string): Promise<DataVersion> {
    return this.#data.dataVersion(ref);
  }

  // ── control-plane (capability-gated; refuses when a flag is absent) ───────────────

  async openPullRequest(input: PullRequestInput): Promise<PullRequestRef> {
    requireCapability(this.capabilities, 'pr', HOST_ID);
    return this.#control.openPullRequest(input);
  }

  async manageWebhook(input: WebhookInput): Promise<WebhookRef> {
    requireCapability(this.capabilities, 'webhooks', HOST_ID);
    return this.#control.manageWebhook(input);
  }

  verifyWebhook(headers: Record<string, string>, body: Uint8Array): boolean {
    // 'webhooks' is advertised; verification is synchronous and MUST precede any action (FR-010).
    requireCapability(this.capabilities, 'webhooks', HOST_ID);
    let secret: string;
    try {
      secret = this.#auth.webhookSecret();
    } catch {
      // No resolvable secret → cannot verify → reject (NFR-008: never act on the unverifiable).
      return false;
    }
    return verifyGitLabWebhook(headers, body, secret);
  }

  async reportCheck(input: CheckInput): Promise<void> {
    requireCapability(this.capabilities, 'checks', HOST_ID);
    await this.#control.reportCheck(input);
  }

  // ── capabilities GitLab does NOT advertise in the MVP set → refuse cleanly (FR-005) ──

  async manageRelease(_input: ReleaseInput): Promise<ReleaseRef> {
    // Not in { pr, webhooks, checks }; the gate throws UnsupportedCapability('releases','gitlab').
    requireCapability(this.capabilities, 'releases', HOST_ID);
    // Unreachable — kept for an exhaustive contract surface. TODO(M3): add Releases when advertised.
    throw new Error('unreachable: releases not advertised');
  }

  async createRepo(_input: RepoInput): Promise<RepoRef> {
    requireCapability(this.capabilities, 'repo:create', HOST_ID);
    throw new Error('unreachable: repo:create not advertised');
  }
}

/**
 * Factory mirroring Appendix J Listing 22 — `(ctx) => new GitLabProvider(ctx.auth)`. The kernel
 * supplies the resolved `GitAuth` and the per-site repo coordinates at boot. The repo
 * coordinates (url/dir/projectId) come from the resolved ever.yml config.
 */
export function createGitLabProvider(
  ctx: { auth: GitAuth },
  repo: Omit<GitLabProviderOptions, 'auth'>,
): GitLabProvider {
  return new GitLabProvider({ auth: ctx.auth, ...repo });
}

/** Re-export the capability vocabulary for callers that test support before invoking. */
export type { Capability };
