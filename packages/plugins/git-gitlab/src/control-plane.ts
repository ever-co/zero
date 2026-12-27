/**
 * GitLab control-plane (FR-003/FR-005/FR-007, §35, §72.1, Appendix J Listing 22) — backed by
 * `@gitbeaker/rest` (Gitbeaker). Capabilities advertised by `git-gitlab`: { pr, webhooks, checks }.
 *
 * The headline mapping (FR-007): `openPullRequest` opens a GitLab MERGE REQUEST via
 * `MergeRequests.create`, returning `kind: 'merge-request'`. Callers invoke the SAME operation as
 * on GitHub and never branch on host identity — that is the swap-proof proof (M3).
 *
 * GitLab does NOT advertise 'releases'/'repo:create' in the MVP capability set, so those ops are
 * gated off in `provider.ts` and never reach this module (they refuse with UnsupportedCapability).
 *
 * Gitbeaker's resource API is stable: `new Gitlab({ host, token })` then resource groups
 * (`MergeRequests`, `ProjectHooks`, `Commits`). We keep usage minimal and access return fields
 * through a narrow local result shape so this file typechecks irrespective of Gitbeaker's exact
 * generated types (skipLibCheck is on for the lib's own .d.ts). TODO(M3): tighten to Gitbeaker's
 * exported result types once the dependency is installed and its surface is pinned.
 */

import { Gitlab } from '@gitbeaker/rest';

import type {
  CheckInput,
  PullRequestInput,
  PullRequestRef,
  WebhookInput,
} from './contract.js';
import { MissingSecret } from './errors.js';

/** Narrow shapes for the Gitbeaker return values we actually read. */
interface MergeRequestResult {
  iid?: number;
  id?: number;
  web_url?: string;
}
interface HookResult {
  id?: number;
}

/** The subset of the Gitbeaker client surface this control-plane invokes. */
interface GitLabApi {
  MergeRequests: {
    create(
      projectId: string | number,
      sourceBranch: string,
      targetBranch: string,
      title: string,
      options?: { description?: string },
    ): Promise<MergeRequestResult>;
  };
  ProjectHooks: {
    add(
      projectId: string | number,
      url: string,
      options?: Record<string, unknown>,
    ): Promise<HookResult>;
  };
  Commits: {
    // GitLab "commit status" == a CI check on a commit/ref (the 'checks' capability).
    editStatus(
      projectId: string | number,
      sha: string,
      state: string,
      options?: Record<string, unknown>,
    ): Promise<unknown>;
  };
}

/** The default GitLab base URL when a host is not configured. */
export const DEFAULT_GITLAB_HOST = 'https://gitlab.com' as const;

/**
 * Resolve a webhook signing secret by its reference NAME (the `secretEnv` from `WebhookInput`).
 * Returns the resolved value, or `undefined`/empty when unresolved (→ `MissingSecret`). The secret
 * value is sourced by reference (FR-020) — never from ever.yml. Mirrors the `@ever-zero/git-github`
 * `SecretLookup` seam so both hosts register hooks with the SAME secret `verifyWebhook` checks.
 */
export type SecretLookup = (name: string) => string | undefined;

/** Config to construct the control-plane: host + project id + token and webhook-secret callbacks. */
export interface ControlPlaneConfig {
  /** GitLab base URL (e.g. 'https://gitlab.com'). */
  readonly host: string;
  /** The numeric id or 'group/project' path of the data repo on GitLab. */
  readonly projectId: string | number;
  /** Lazily yields the resolved access token (FR-020) — only called when a control-plane op runs. */
  readonly token: () => string;
  /**
   * Resolve the webhook signing secret by name (for `manageWebhook`'s `secretEnv`). This is the
   * shared `x-gitlab-token` value GitLab stores server-side and echoes on every delivery, and is
   * exactly what `verifyGitLabWebhook` matches against — so the hook MUST be registered with this
   * value, NOT the API access `token()`. Optional for back-compat: when omitted, `manageWebhook`
   * cannot resolve a secret and refuses with `MissingSecret` rather than silently using the token.
   */
  readonly secret?: SecretLookup;
}

/** The GitLab commit-status states the 'checks' surface maps onto. */
export type GitLabCommitState = 'pending' | 'running' | 'success' | 'failed' | 'canceled';

/**
 * Map our framework status → a GitLab commit-status state (the 'checks' surface). Exported as a
 * pure, tested seam: `queued→pending`, `in_progress→running`, and on `completed` the conclusion
 * decides `success`/`failed`/`canceled` (a `neutral` or absent conclusion ⇒ `canceled`).
 */
export function toGitLabState(input: CheckInput): GitLabCommitState {
  if (input.status === 'queued') return 'pending';
  if (input.status === 'in_progress') return 'running';
  // completed → success | failed | canceled (from conclusion)
  if (input.conclusion === 'success') return 'success';
  if (input.conclusion === 'failure') return 'failed';
  return 'canceled';
}

/** Throw a clear error if a required string field is missing/blank — keeps API calls well-formed. */
function requireField(value: string, field: string, op: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`@ever-zero/git-gitlab ${op}: '${field}' must be a non-empty string`);
  }
  return value;
}

/**
 * The GitLab control-plane. Constructs the Gitbeaker client lazily (on first op) so importing the
 * provider has no side effects and the token is resolved only when actually used (FR-012/FR-020).
 */
export class GitLabControlPlane {
  readonly #cfg: ControlPlaneConfig;
  #api: GitLabApi | undefined;

  constructor(cfg: ControlPlaneConfig) {
    this.#cfg = cfg;
  }

  #client(): GitLabApi {
    if (!this.#api) {
      // `Gitlab`'s instance is structurally a superset of `GitLabApi`; narrow via unknown.
      this.#api = new Gitlab({
        host: this.#cfg.host,
        token: this.#cfg.token(),
      }) as unknown as GitLabApi;
    }
    return this.#api;
  }

  /** FR-007: open a MERGE REQUEST; expose the one operation; report `kind: 'merge-request'`. */
  async openPullRequest(input: PullRequestInput): Promise<PullRequestRef> {
    requireField(input.from, 'from', 'openPullRequest');
    requireField(input.to, 'to', 'openPullRequest');
    requireField(input.title, 'title', 'openPullRequest');
    const mr = await this.#client().MergeRequests.create(
      this.#cfg.projectId,
      input.from,
      input.to,
      input.title,
      input.body ? { description: input.body } : {},
    );
    const id = String(mr.iid ?? mr.id ?? '');
    return {
      id,
      // Prefer the server-returned canonical URL; otherwise compose a best-effort fallback that
      // includes the project path (not just the host) so the link is usable.
      url: mr.web_url ?? `${this.#cfg.host}/${this.#cfg.projectId}/-/merge_requests/${id}`,
      kind: 'merge-request',
    };
  }

  /** Register a project webhook for the given events. Returns the GitLab hook id. */
  async manageWebhook(input: WebhookInput): Promise<{ id: string }> {
    requireField(input.url, 'url', 'manageWebhook');
    requireField(input.secretEnv, 'secretEnv', 'manageWebhook');
    if (!Array.isArray(input.events) || input.events.length === 0) {
      throw new TypeError(
        "@ever-zero/git-gitlab manageWebhook: 'events' must be a non-empty array of event names",
      );
    }
    // Resolve the WEBHOOK signing secret by reference (FR-020) — this is the value GitLab echoes
    // in `x-gitlab-token` and that `verifyGitLabWebhook` matches against. It MUST be the webhook
    // secret, not the API access `token()`: registering with the access token would make every
    // inbound delivery unverifiable in production (the verifier could never match).
    const secretValue = this.#cfg.secret?.(input.secretEnv);
    if (secretValue === undefined || secretValue === '') {
      throw new MissingSecret(input.secretEnv);
    }
    const events = new Set(input.events);
    const hook = await this.#client().ProjectHooks.add(this.#cfg.projectId, input.url, {
      pushEvents: events.has('push'),
      mergeRequestsEvents: events.has('merge_request') || events.has('pull_request'),
      // Additive event mappings (default false unless requested) so callers can subscribe to the
      // common GitLab hook surfaces through the same `events: string[]` contract field.
      tagPushEvents: events.has('tag_push'),
      issuesEvents: events.has('issues') || events.has('issue'),
      noteEvents: events.has('note'),
      pipelineEvents: events.has('pipeline'),
      releasesEvents: events.has('release') || events.has('releases'),
      // GitLab stores this shared secret server-side and returns it verbatim in `x-gitlab-token`
      // on every delivery; `verifyGitLabWebhook` compares the header to the resolved webhook secret.
      token: secretValue,
      enableSslVerification: true,
    });
    return { id: String(hook.id ?? '') };
  }

  /** Report a status check by writing a GitLab commit status on the target ref ('checks'). */
  async reportCheck(input: CheckInput): Promise<void> {
    requireField(input.ref, 'ref', 'reportCheck');
    requireField(input.name, 'name', 'reportCheck');
    await this.#client().Commits.editStatus(this.#cfg.projectId, input.ref, toGitLabState(input), {
      name: input.name,
      context: input.name,
    });
  }
}
