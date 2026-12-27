/**
 * @ever-zero/git-generic — `GenericProvider`: the universal Git floor (FR-002, FR-006, AC-5).
 *
 * The fallback provider for self-hosted / unknown hosts. It implements the FULL data-plane over
 * isomorphic-git against ANY remote (including raw SSH / a bare remote with no host API), and
 * advertises NO control-plane capability — `capabilities` is empty, so EVERY control-plane method
 * refuses with `UnsupportedCapability`, never a silent no-op or partial perform (FR-005).
 *
 * Selected declaratively with `git: generic` in ever.yml; the kernel constructs it once at boot
 * with a resolved {@link GitAuth} (Appendix J Listing 22 shape: `(ctx) => new GenericProvider(...)`).
 */

import { EMPTY_CAPABILITIES, requireCapability } from './capability.js';
import type {
  Blob,
  CapabilitySet,
  CheckInput,
  CommitInput,
  CommitResult,
  DataVersion,
  GitAuth,
  GitProvider,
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
import { IsomorphicDataPlane } from './data-plane.js';
import type { DataPlaneOptions } from './data-plane.js';

/** The stable id for the universal floor; the value ever.yml selects with `git: generic`. */
export const GENERIC_PROVIDER_ID = 'generic' as const;

/** Construction options for {@link GenericProvider}: the data-plane backend + resolved auth. */
export type GenericProviderOptions = DataPlaneOptions;

export class GenericProvider implements GitProvider {
  readonly id = GENERIC_PROVIDER_ID;

  /** ∅ — the universal floor advertises NO control-plane ability (FR-006, AC-5). */
  readonly capabilities: CapabilitySet = EMPTY_CAPABILITIES;

  private readonly dataPlane: IsomorphicDataPlane;
  /** Kept so a future control-plane-bearing host could resolve credentials; unused by the floor. */
  private readonly auth: GitAuth;

  constructor(opts: GenericProviderOptions) {
    this.auth = opts.auth;
    this.dataPlane = new IsomorphicDataPlane(opts);
  }

  // ─────────────────────────── data-plane (works on ANY remote) ───────────────────────────

  clone(url: string, ref?: string): Promise<void> {
    return this.dataPlane.clone(url, ref);
  }

  pull(ref?: string): Promise<void> {
    return this.dataPlane.pull(ref);
  }

  readTree(ref: string, path?: string): Promise<RepoTree> {
    return this.dataPlane.readTree(ref, path);
  }

  readBlob(ref: string, path: string): Promise<Blob> {
    return this.dataPlane.readBlob(ref, path);
  }

  branch(name: string, from?: string): Promise<void> {
    return this.dataPlane.branch(name, from);
  }

  commit(input: CommitInput): Promise<CommitResult> {
    return this.dataPlane.commit(input);
  }

  /**
   * Push `branch` (default: current). On a non-fast-forward (the remote advanced since the read,
   * research.md D9) the behavior follows the data-plane's `concurrencyPolicy` — `'auto-rebase'` by
   * default (governance): replay Ever Zero's commit onto the new remote head and
   * retry, bounded. A REAL content conflict (both sides changed the same fact) never force-pushes;
   * it falls back to the typed `PushRejected`. `'fail-safe'` keeps the legacy refuse-and-re-read.
   * The optional `opts.force` is an additive escape hatch (default: a safe non-force push) — use
   * sparingly, a force push is not reviewable (Principle 10) and skips the concurrency handling.
   */
  push(branch?: string, opts?: { force?: boolean }): Promise<void> {
    return this.dataPlane.push(branch, opts);
  }

  dataVersion(ref: string): Promise<DataVersion> {
    return this.dataPlane.dataVersion(ref);
  }

  // ─────────────────── control-plane: capabilities = ∅ → every op refuses ───────────────────
  // Each method enforces its flag via the capability gate; since the set is empty, the guard
  // throws UnsupportedCapability before any work — total refusal, never a partial perform (FR-005).

  openPullRequest(_input: PullRequestInput): Promise<PullRequestRef> {
    requireCapability(this.capabilities, 'pr', this.id);
    // Unreachable: the guard above always throws for the generic floor. Returned for type totality.
    return Promise.reject(new Error('unreachable'));
  }

  manageWebhook(_input: WebhookInput): Promise<WebhookRef> {
    requireCapability(this.capabilities, 'webhooks', this.id);
    return Promise.reject(new Error('unreachable'));
  }

  /**
   * The generic floor manages no webhooks, so it can verify none: a signature it never issued
   * cannot be trusted. Returns `false` (→ reject) for every payload, the safe default (FR-010).
   * (It does NOT throw here because `verifyWebhook` is a boolean predicate, not a control-plane
   * action — the runtime calls it to DECIDE whether to act, and the floor's answer is always "no".)
   */
  verifyWebhook(_headers: Record<string, string>, _body: Uint8Array): boolean {
    return false;
  }

  reportCheck(_input: CheckInput): Promise<void> {
    requireCapability(this.capabilities, 'checks', this.id);
    return Promise.reject(new Error('unreachable'));
  }

  manageRelease(_input: ReleaseInput): Promise<ReleaseRef> {
    requireCapability(this.capabilities, 'releases', this.id);
    return Promise.reject(new Error('unreachable'));
  }

  createRepo(_input: RepoInput): Promise<RepoRef> {
    requireCapability(this.capabilities, 'repo:create', this.id);
    return Promise.reject(new Error('unreachable'));
  }
}
