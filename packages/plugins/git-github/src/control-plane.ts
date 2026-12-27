/**
 * @ever-zero/git-github — the GitHub CONTROL-PLANE, backed by Octokit (@octokit/rest).
 *
 * Each method here is capability-flagged (FR-003): the provider routes every call through
 * `assertCapable` first, so a host that does not advertise the flag refuses cleanly (FR-005). On
 * GitHub all five flags are present (`pr`, `webhooks`, `checks`, `releases`, `repo:create`), so
 * these are the live implementations. `openPullRequest` returns `kind: 'pull-request'`; the GitLab
 * sibling returns `'merge-request'` from the SAME contract method, so callers never branch on host
 * identity (FR-007).
 *
 * Octokit's REST namespace (`octokit.rest.*`) is the stable, long-lived surface; we keep usage
 * minimal and on the documented endpoints. The token is resolved by reference (FR-020) and passed
 * to the Octokit constructor by the plugin entry.
 */

import { Octokit } from '@octokit/rest';

import type {
  CheckInput,
  PullRequestInput,
  PullRequestRef,
  ReleaseInput,
  ReleaseRef,
  RepoInput,
  RepoRef,
  WebhookInput,
  WebhookRef,
} from './contract.js';
import { MissingSecret } from './errors.js';

/** A `secret(name) => value` lookup the control-plane uses to resolve a webhook secret value. */
export type SecretLookup = (name: string) => string | undefined;

export interface ControlPlaneOptions {
  /** `owner/repo` slug of the data repo (e.g. 'ever-co/acme-facts'). */
  readonly repo: string;
  /** A constructed, authenticated Octokit client. */
  readonly octokit: Octokit;
  /** Resolve a secret value by name (for `manageWebhook`'s `secretEnv`). */
  readonly secret: SecretLookup;
}

/** Owner + repo, parsed from an `owner/repo` slug. */
export interface RepoCoordinates {
  readonly owner: string;
  readonly repo: string;
}

// `owner/repo` with an optional trailing `.git`. Owner/repo may not contain `/` or whitespace; the
// non-greedy repo group lets the optional `.git` suffix be stripped without swallowing real names.
const REPO_SLUG_RE = /^([^/\s]+)\/([^/\s]+?)(?:\.git)?$/;

/**
 * Split an `owner/repo` slug into its parts; throws a clear `TypeError` on a malformed slug.
 * Accepts an optional trailing `.git` and surrounding whitespace.
 */
export function parseRepoSlug(slug: string): RepoCoordinates {
  if (typeof slug !== 'string' || slug.trim() === '') {
    throw new TypeError(`invalid GitHub repo slug ${JSON.stringify(slug)}: expected 'owner/repo'`);
  }
  const m = REPO_SLUG_RE.exec(slug.trim());
  if (!m || !m[1] || !m[2]) {
    throw new TypeError(`invalid GitHub repo slug '${slug}': expected 'owner/repo'`);
  }
  return { owner: m[1], repo: m[2] };
}

/** Throw a clear error if a required string field is missing/blank — keeps API calls well-formed. */
function requireField(value: string, field: string, op: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`@ever-zero/git-github ${op}: '${field}' must be a non-empty string`);
  }
  return value;
}

/** The GitHub control-plane operations, each on a documented Octokit REST endpoint. */
export class GitHubControlPlane {
  readonly #octokit: Octokit;
  readonly #owner: string;
  readonly #repo: string;
  readonly #secret: SecretLookup;

  constructor(opts: ControlPlaneOptions) {
    const { owner, repo } = parseRepoSlug(opts.repo);
    this.#octokit = opts.octokit;
    this.#owner = owner;
    this.#repo = repo;
    this.#secret = opts.secret;
  }

  /** The parsed `{ owner, repo }` this control-plane targets (facts only — §45). */
  get coordinates(): RepoCoordinates {
    return { owner: this.#owner, repo: this.#repo };
  }

  /** Open a pull request (requires 'pr'). Returns `kind: 'pull-request'` (FR-007, AC-4). */
  async openPullRequest(input: PullRequestInput): Promise<PullRequestRef> {
    requireField(input.from, 'from', 'openPullRequest');
    requireField(input.to, 'to', 'openPullRequest');
    requireField(input.title, 'title', 'openPullRequest');
    const res = await this.#octokit.rest.pulls.create({
      owner: this.#owner,
      repo: this.#repo,
      head: input.from,
      base: input.to,
      title: input.title,
      ...(input.body !== undefined ? { body: input.body } : {}),
    });
    return {
      id: String(res.data.number),
      url: res.data.html_url,
      kind: 'pull-request',
    };
  }

  /** Create a repo webhook (requires 'webhooks'). The signing secret is resolved by reference. */
  async manageWebhook(input: WebhookInput): Promise<WebhookRef> {
    requireField(input.url, 'url', 'manageWebhook');
    requireField(input.secretEnv, 'secretEnv', 'manageWebhook');
    if (!Array.isArray(input.events) || input.events.length === 0) {
      throw new TypeError(
        "@ever-zero/git-github manageWebhook: 'events' must be a non-empty array of event names",
      );
    }
    const secretValue = this.#secret(input.secretEnv);
    if (secretValue === undefined || secretValue === '') {
      throw new MissingSecret(input.secretEnv);
    }
    const res = await this.#octokit.rest.repos.createWebhook({
      owner: this.#owner,
      repo: this.#repo,
      events: input.events,
      config: {
        url: input.url,
        content_type: 'json',
        secret: secretValue,
        insecure_ssl: '0',
      },
    });
    return { id: String(res.data.id) };
  }

  /** Report a status check (requires 'checks'). */
  async reportCheck(input: CheckInput): Promise<void> {
    requireField(input.ref, 'ref', 'reportCheck');
    requireField(input.name, 'name', 'reportCheck');
    await this.#octokit.rest.checks.create({
      owner: this.#owner,
      repo: this.#repo,
      name: input.name,
      head_sha: input.ref,
      status: input.status,
      ...(input.conclusion !== undefined ? { conclusion: input.conclusion } : {}),
    });
  }

  /** Create a release (requires 'releases'). */
  async manageRelease(input: ReleaseInput): Promise<ReleaseRef> {
    requireField(input.tag, 'tag', 'manageRelease');
    const res = await this.#octokit.rest.repos.createRelease({
      owner: this.#owner,
      repo: this.#repo,
      tag_name: input.tag,
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.notes !== undefined ? { body: input.notes } : {}),
    });
    return { id: String(res.data.id), url: res.data.html_url };
  }

  /** Create a repository under the authenticated user (requires 'repo:create'). */
  async createRepo(input: RepoInput): Promise<RepoRef> {
    requireField(input.name, 'name', 'createRepo');
    const res = await this.#octokit.rest.repos.createForAuthenticatedUser({
      name: input.name,
      ...(input.private !== undefined ? { private: input.private } : {}),
    });
    return { url: res.data.html_url };
  }
}

/**
 * Additional Octokit constructor options forwarded verbatim (e.g. `baseUrl` for GitHub Enterprise,
 * `userAgent`, `request`). The `auth` field is always set from the resolved token and cannot be
 * overridden here. Defaults to none — current behavior is preserved when omitted.
 */
export type OctokitExtraOptions = Omit<ConstructorParameters<typeof Octokit>[0] & object, 'auth'>;

/**
 * Construct an authenticated Octokit client from a resolved token (FR-020). An optional `extra`
 * bag is forwarded to the Octokit constructor for GitHub Enterprise (`baseUrl`) or a custom
 * `userAgent`/`request` transport; the resolved token always wins for `auth`.
 */
export function makeOctokit(token: string, extra?: OctokitExtraOptions): Octokit {
  return new Octokit({ ...(extra ?? {}), auth: token });
}
