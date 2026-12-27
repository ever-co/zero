/**
 * @ever-zero/git-core — the CANONICAL universal data-plane, backed by `isomorphic-git` (pure-JS).
 *
 * This is the tier that works on ANY remote — even raw SSH — and runs with NO local `git` binary
 * (NFR-002, NFR-003, Appendix L.4). It clones into a working dir, reads the tree/blobs at a ref,
 * writes facts as a discrete reviewable commit, and pushes. The control-plane (Octokit / Gitbeaker)
 * is layered on top in each host adapter; this file has zero host-SDK knowledge, which is what keeps
 * it edge-safe and host-agnostic.
 *
 * Extracted from the three git-* adapters (008 T061) where the isomorphic-git data-plane was vendored
 * 3× with small, test-locked divergences (dataVersion derivation, the push-rejection error type, the
 * commit ref/author strategy, the onAuth anonymous fallback, path normalization, single-branch clone
 * default). This class is their SUPERSET: the DEFAULTS reproduce git-github's `DataPlane` behavior
 * verbatim (the fullest), and each divergence is an OPTION so git-generic and git-gitlab construct it
 * with their own strategy and keep byte-for-byte behavior. `fs`/`http` are OPTIONAL (default to
 * `node:fs` + `isomorphic-git/http/node`) so github/gitlab get the bundled backend while git-generic
 * injects its edge-safe clients.
 *
 * D9 — commit+push concurrency (research.md D9, governance). On a non-fast-forward
 * (the remote advanced since the read) `push`'s default is `concurrencyPolicy: 'auto-rebase'`:
 * re-read the new remote head, replay Ever Zero's commit onto it via isomorphic-git's 3-way merge, and
 * retry, BOUNDED so a hot remote cannot loop forever. A REAL content conflict (both sides changed the
 * same fact) is never force-pushed — it falls back to the host's typed push-rejection error (no data
 * loss). `'fail-safe'` (the previous default) stays selectable.
 */

import nodeFs from 'node:fs';

// isomorphic-git ships BOTH a namespace and a default export whose members are the same functions.
// Different adapter test suites mock it differently — git-github/git-generic against the NAMESPACE
// (`import * as git` / `vi.spyOn(git, …)`), git-gitlab against `{ default }`. Resolve to whichever
// carries the API surface so a single canonical file works under every mock and against the real
// package. The generic suite's `vi.spyOn(git, 'push')` requires we prefer the namespace when it
// carries the methods (the real module + the namespace mock), and only fall through to `.default`
// when the namespace is empty (git-gitlab's `{ default: igit }` mock).
import * as gitNs from 'isomorphic-git';
import httpNodeDefault from 'isomorphic-git/http/node';

import type {
  Blob,
  CommitInput,
  CommitResult,
  DataVersion,
  GitAuth,
  RepoTree,
  TreeEntry,
} from './contract.js';
import {
  dataVersionFromOid,
  dataVersionFromTreeOid,
  makeDataVersion,
} from './data-version.js';
import { assertFactsOnly as canonicalAssertFactsOnly, type FactPathLike } from './facts.js';
import {
  isRealMergeConflict,
  DEFAULT_CONCURRENCY_POLICY,
  DEFAULT_REBASE_RETRIES,
  type ConcurrencyPolicy,
} from './rebase.js';

/**
 * The live isomorphic-git API object. Prefer the NAMESPACE when it carries the methods as named
 * exports (the real package and the namespace-shaped mocks — this is what git-generic's
 * `vi.spyOn(git, …)` intercepts), and only fall through to the DEFAULT export for a `{ default }`-only
 * mock (git-gitlab's suite). We probe with the `in` operator, NOT property access: under vitest a
 * partial ESM mock throws "No <name> export is defined" on GETTING an undefined named export, but the
 * `in` (has) check is safe. Typed as the namespace so every call stays type-checked against the real
 * signatures.
 */
function resolveGit(ns: typeof gitNs): typeof gitNs {
  if ('clone' in ns) return ns; // real module + namespace-shaped mocks (spy-able).
  const dflt = (ns as unknown as { default?: typeof gitNs }).default;
  return dflt ?? ns; // `{ default: igit }`-shaped mock (git-gitlab).
}
const git: typeof gitNs = resolveGit(gitNs);

/** The default http transport (`isomorphic-git/http/node`), used when no `http` is injected. */
const defaultHttp = httpNodeDefault as unknown;

/**
 * The filesystem isomorphic-git reads/writes through. Node's `fs` by default; an explicit `fs` is
 * injected at the edge / on Deno (Appendix L.5 watch item). Typed loosely because isomorphic-git's
 * `CallbackFsClient`/`PromiseFsClient` union is satisfied structurally by `node:fs` and the injected
 * promise clients git-generic passes.
 */
export type GitFs = typeof nodeFs;

/** The HTTP client isomorphic-git uses for clone/fetch/push (e.g. `isomorphic-git/http/node`). */
export type GitHttp = unknown;

/** The default committer identity for the merge step when no author is configured. */
export const DEFAULT_AUTHOR = { name: 'ever', email: 'ever@localhost' } as const;

/** How `dataVersion` is derived from a resolved ref (see ./data-version.ts). */
export type DataVersionKind = 'commit-oid' | 'tree-oid' | 'tree-sha256';

/** How `commit` selects/creates the target branch before staging + committing. */
export type CommitMode =
  /** Commit with `ref: refs/heads/<branch>` (git-github / git-gitlab). */
  | 'ref'
  /** Commit to the current HEAD; `input.branch` is checked out first if given (git-generic). */
  | 'head'
  /** Checkout `<branch>` or create it from HEAD, then commit with `ref: refs/heads/<branch>` (git-gitlab). */
  | 'checkout-or-create';

/** How `push` names the remote ref it updates. */
export type RemoteRefMode =
  /** `remoteRef: refs/heads/<ref>` (git-github). */
  | 'refs/heads'
  /** `remoteRef: <ref>` (git-gitlab). */
  | 'ref'
  /** omit `remoteRef` entirely (git-generic). */
  | 'none';

/** A committer signature isomorphic-git accepts (optionally with deterministic timestamps). */
export interface CommitSignature {
  name: string;
  email: string;
  timestamp?: number;
  timezoneOffset?: number;
}

/**
 * The behavior strategy that distinguishes the three host data-planes. Every field is OPTIONAL and
 * defaults to git-github's behavior (the fullest), so a bare `new IsomorphicDataPlane({ auth, dir })`
 * reproduces git-github's `DataPlane`. git-generic and git-gitlab pass the fields that differ.
 */
export interface DataPlaneStrategy {
  /** How `dataVersion` is derived. Default `'commit-oid'` (git-github). */
  readonly dataVersionKind?: DataVersionKind;
  /**
   * The push-rejection error factory. Called when a push cannot land (non-fast-forward exhausted, a
   * real content conflict, or any push failure). Default: a generic `Error` — hosts inject their
   * typed `PushConflict` / `PushRejected` / inline error so `instanceof`/message assertions hold.
   */
  readonly conflictError?: (branch: string, cause: unknown) => Error;
  /**
   * The facts-only guard run before any staging. Default: the canonical `assertFactsOnly` (throws the
   * shared `FactsOnlyViolation`). Hosts inject a guard that throws THEIR taxonomy's error.
   */
  readonly factsGuard?: (files: readonly FactPathLike[]) => void;
  /** How `commit` selects the branch. Default `'ref'` (git-github). */
  readonly commitMode?: CommitMode;
  /**
   * Map the caller's `CommitInput.author` to the signature isomorphic-git commits with. Default:
   * identity (the caller's author, git-github/git-generic). git-gitlab stamps deterministic
   * timestamps. Whatever this returns is passed as BOTH `author` and `committer` when it yields a
   * signature carrying a timestamp; otherwise just as `author` (git-github's shape).
   */
  readonly commitSignature?: (author: { name: string; email: string }) => CommitSignature;
  /**
   * When true (git-generic), `onAuth` swallows a throwing `auth.https()` and returns `undefined` so
   * an anonymous/public remote proceeds unauthenticated. Default false (git-github/git-gitlab
   * propagate the throw).
   */
  readonly anonymousAuthFallback?: boolean;
  /**
   * When true (git-generic), a non-`PushRejectedError` throw from `git.push` PROPAGATES (it is not a
   * rejected-ref condition). Default false (git-github/git-gitlab route every push throw through the
   * rejected path → the host's conflict error).
   */
  readonly rethrowNonRejectPush?: boolean;
  /** How `push` names the remote ref. Default `'refs/heads'` (git-github). */
  readonly remoteRefMode?: RemoteRefMode;
  /**
   * When true (git-github/git-generic), commit file paths are normalized + traversal-guarded via
   * {@link normalizeRepoPath} before writing. Default true. git-gitlab writes the raw path (false).
   */
  readonly normalizePaths?: boolean;
  /** The default `singleBranch` for clone/pull. Default true (git-github); git-generic/gitlab false. */
  readonly singleBranch?: boolean;
  /** Optional CORS proxy for browser/edge transports (git-generic). */
  readonly corsProxy?: string;
}

/** Everything the canonical data-plane needs — the superset of the three adapters' option shapes. */
export interface DataPlaneOptions extends DataPlaneStrategy {
  /** Resolved credentials for HTTPS basic auth (FR-020). */
  readonly auth: GitAuth;
  /** Absolute path to the working directory the data repo is cloned into. */
  readonly dir: string;
  /** The filesystem implementation. Defaults to `node:fs` (edge/Deno inject their own). */
  readonly fs?: GitFs;
  /** The http transport. Defaults to `isomorphic-git/http/node` (edge/Deno inject their own). */
  readonly http?: GitHttp;
  /** The default branch when a ref is omitted. Defaults to 'main'. */
  readonly defaultBranch?: string;
  /** The remote URL (https). Set by `clone`; reused by `pull` / `push`. git-gitlab passes it up front. */
  remoteUrl?: string;
  /** git-gitlab spelling of {@link remoteUrl} (the bundled clone URL). */
  readonly url?: string;
  /**
   * Author identity for `pull`'s merge commit when a fast-forward is not possible. Defaults to
   * {@link DEFAULT_AUTHOR}. Facts commits always carry the caller-supplied author (via
   * {@link DataPlaneStrategy.commitSignature}).
   */
  readonly author?: { readonly name: string; readonly email: string };
  /** Clone shallowly to `depth` commits (git-github). Omitted ⇒ a full clone. */
  readonly cloneDepth?: number;
  /** How `push` behaves on a non-fast-forward (research.md D9). Defaults to `'auto-rebase'`. */
  readonly concurrencyPolicy?: ConcurrencyPolicy;
  /** Bound on auto-rebase attempts before `push` surfaces the conflict error. Defaults to 3. */
  readonly maxRebaseRetries?: number;
}

/** The committer identity the merge step expects (a structural author). */
type Author = { name: string; email: string };

/**
 * The canonical shared data-plane. One instance per resolved provider (resolution happens once at
 * boot, §75.3); the request path never re-clones.
 */
export class IsomorphicDataPlane {
  readonly #auth: GitAuth;
  readonly #dir: string;
  readonly #fs: GitFs;
  readonly #http: unknown;
  readonly #defaultBranch: string;
  readonly #author: Author;
  readonly #cloneDepth: number | undefined;
  readonly #singleBranch: boolean;
  readonly #concurrencyPolicy: ConcurrencyPolicy;
  readonly #maxRebaseRetries: number;
  readonly #corsProxy: string | undefined;
  #remoteUrl: string | undefined;

  // ── behavior strategy (github-matching defaults) ──
  readonly #dataVersionKind: DataVersionKind;
  readonly #conflictError: (branch: string, cause: unknown) => Error;
  readonly #factsGuard: (files: readonly FactPathLike[]) => void;
  readonly #commitMode: CommitMode;
  readonly #commitSignature: (author: Author) => CommitSignature;
  readonly #anonymousAuthFallback: boolean;
  readonly #rethrowNonRejectPush: boolean;
  readonly #remoteRefMode: RemoteRefMode;
  readonly #normalizePaths: boolean;

  constructor(opts: DataPlaneOptions) {
    this.#auth = opts.auth;
    this.#dir = opts.dir;
    this.#fs = opts.fs ?? nodeFs;
    this.#http = opts.http ?? defaultHttp;
    this.#defaultBranch = opts.defaultBranch ?? 'main';
    this.#author = opts.author
      ? { name: opts.author.name, email: opts.author.email }
      : { ...DEFAULT_AUTHOR };
    this.#cloneDepth = opts.cloneDepth;
    this.#singleBranch = opts.singleBranch ?? true;
    this.#concurrencyPolicy = opts.concurrencyPolicy ?? DEFAULT_CONCURRENCY_POLICY;
    // Clamp to ≥1 so 'auto-rebase' always tries at least once even on a non-positive bound.
    this.#maxRebaseRetries = Math.max(1, opts.maxRebaseRetries ?? DEFAULT_REBASE_RETRIES);
    this.#corsProxy = opts.corsProxy;
    this.#remoteUrl = opts.remoteUrl ?? opts.url;

    this.#dataVersionKind = opts.dataVersionKind ?? 'commit-oid';
    this.#conflictError =
      opts.conflictError ??
      ((branch, cause) =>
        new Error(`push to '${branch}' rejected (non-fast-forward)`, cause !== undefined ? { cause } : undefined));
    this.#factsGuard = opts.factsGuard ?? canonicalAssertFactsOnly;
    this.#commitMode = opts.commitMode ?? 'ref';
    this.#commitSignature = opts.commitSignature ?? ((a) => ({ name: a.name, email: a.email }));
    this.#anonymousAuthFallback = opts.anonymousAuthFallback ?? false;
    this.#rethrowNonRejectPush = opts.rethrowNonRejectPush ?? false;
    this.#remoteRefMode = opts.remoteRefMode ?? 'refs/heads';
    this.#normalizePaths = opts.normalizePaths ?? true;
  }

  /**
   * isomorphic-git's `onAuth` callback, fed from the by-reference credentials (FR-020). With
   * {@link DataPlaneStrategy.anonymousAuthFallback} a throwing `https()` yields `undefined` so a
   * public remote proceeds unauthenticated; otherwise the throw propagates.
   */
  #onAuth = (): { username: string; password: string } | void => {
    if (!this.#anonymousAuthFallback) return this.#auth.https();
    try {
      return this.#auth.https();
    } catch {
      return undefined;
    }
  };

  #base() {
    return { fs: this.#fs, dir: this.#dir, http: this.#http } as const;
  }

  /**
   * Clone the data repo into the working dir. `url` may be omitted when the plane was constructed
   * with a bundled `url` (git-gitlab); `ref` selects the branch to check out.
   */
  async clone(url?: string, ref?: string): Promise<void> {
    const remote = url ?? this.#remoteUrl;
    if (remote === undefined) {
      throw new Error('clone: no remote URL — pass one or construct the data-plane with `url`.');
    }
    this.#remoteUrl = remote;
    await git.clone({
      fs: this.#fs,
      dir: this.#dir,
      http: this.#http as never,
      url: remote,
      ref: ref ?? this.#defaultBranch,
      singleBranch: this.#singleBranch,
      ...(this.#cloneDepth !== undefined ? { depth: this.#cloneDepth } : {}),
      ...(this.#corsProxy !== undefined ? { corsProxy: this.#corsProxy } : {}),
      onAuth: this.#onAuth,
    });
  }

  /** Fast-forward the working dir to the latest of `ref` (or the default branch). */
  async pull(ref?: string): Promise<void> {
    const branch = ref ?? (await this.#pullDefaultRef());
    await git.pull({
      fs: this.#fs,
      dir: this.#dir,
      http: this.#http as never,
      ...(branch !== undefined ? { ref: branch } : {}),
      singleBranch: true,
      author: this.#author,
      onAuth: this.#onAuth,
    });
  }

  /**
   * The ref `pull` fast-forwards when none is given. git-github/git-gitlab use the default branch;
   * git-generic (which does not carry a bundled default) uses the current branch.
   */
  async #pullDefaultRef(): Promise<string | undefined> {
    if (this.#commitMode === 'head') return this.#currentBranch();
    return this.#defaultBranch;
  }

  /** Resolve a ref to its deterministic dataVersion (FR-008). */
  async dataVersion(ref: string): Promise<DataVersion> {
    if (this.#dataVersionKind === 'commit-oid') {
      const oid = await git.resolveRef({ fs: this.#fs, dir: this.#dir, ref });
      return dataVersionFromOid(ref, oid);
    }
    // tree-oid / tree-sha256 both hash the TREE OID at the resolved commit.
    const oid = await git.resolveRef({ fs: this.#fs, dir: this.#dir, ref });
    const treeOid = await this.#treeOidAtCommit(oid);
    return this.#dataVersionKind === 'tree-oid'
      ? dataVersionFromTreeOid(ref, treeOid)
      : makeDataVersion(ref, treeOid);
  }

  /** The tree OID a commit OID points at (via readCommit). */
  async #treeOidAtCommit(commitOid: string): Promise<string> {
    const { commit } = await git.readCommit({ fs: this.#fs, dir: this.#dir, oid: commitOid });
    return commit.tree;
  }

  /**
   * Read the tree at `ref` (optionally under `path`). Entries are returned as `{ path, type, oid,
   * mode }`; `dataVersion` is stamped per the configured derivation (§75.4).
   */
  async readTree(ref: string, path?: string): Promise<RepoTree> {
    const commitOid = await git.resolveRef({ fs: this.#fs, dir: this.#dir, ref });
    const version = await this.dataVersion(ref);

    const treeResult = path
      ? await git.readTree({ fs: this.#fs, dir: this.#dir, oid: commitOid, filepath: path })
      : await git.readTree({ fs: this.#fs, dir: this.#dir, oid: commitOid });

    const prefix = path ? `${path.replace(/\/$/, '')}/` : '';
    // isomorphic-git's tree entries are { mode, path, oid, type }. Read only those fields, so a
    // structural local type keeps this sound regardless of the lib's exact .d.ts (no implicit any).
    type IsoTreeEntry = { mode: string; path: string; oid: string; type: string };
    const entries: TreeEntry[] = (treeResult.tree as readonly IsoTreeEntry[]).map(
      (e: IsoTreeEntry): TreeEntry => ({
        path: `${prefix}${e.path}`,
        type: e.type === 'tree' ? 'tree' : 'blob',
        oid: e.oid,
        mode: e.mode,
      }),
    );

    return { ref, entries, dataVersion: version };
  }

  /** Read a single blob's bytes at `ref`/`path`. */
  async readBlob(ref: string, path: string): Promise<Blob> {
    const commitOid = await git.resolveRef({ fs: this.#fs, dir: this.#dir, ref });
    const { blob } = await git.readBlob({
      fs: this.#fs,
      dir: this.#dir,
      oid: commitOid,
      filepath: path,
    });
    // isomorphic-git returns a Uint8Array for blob content.
    return { path, bytes: blob };
  }

  /** Create a branch `name` from `from` (or the current HEAD). */
  async branch(name: string, from?: string): Promise<void> {
    if (from !== undefined) {
      if (this.#commitMode === 'head') {
        // git-generic points the new branch at `from` by checking it out first, then branching.
        await git.checkout({ fs: this.#fs, dir: this.#dir, ref: from });
        await git.branch({ fs: this.#fs, dir: this.#dir, ref: name, checkout: true });
      } else {
        const oid = await git.resolveRef({ fs: this.#fs, dir: this.#dir, ref: from });
        await git.branch({ fs: this.#fs, dir: this.#dir, ref: name, object: oid, checkout: true });
      }
    } else {
      await git.branch({ fs: this.#fs, dir: this.#dir, ref: name, checkout: true });
    }
  }

  /**
   * Write the given FACT files (or deletions) to the working tree, stage them, and create a single
   * discrete, reviewable, reversible commit (FR-009, FR-022). Returns the new commit sha and the
   * `dataVersion` it produced. Does NOT push.
   *
   * FACTS ONLY (FR-022, Principle 1, NFR-005): every input path is validated facts-only BEFORE
   * anything is staged (via the host's {@link DataPlaneStrategy.factsGuard}) — if any path looks like
   * code or a generated artifact, the whole commit is refused and nothing is written. Each path is
   * then (optionally) normalized + validated to stay INSIDE the working dir (no `..` traversal).
   */
  async commit(input: CommitInput): Promise<CommitResult> {
    // Facts-only gate first — total refusal, nothing staged on violation (the data repo is FACTS,
    // never code; FR-022, Principle 1). Runs before path normalization and any fs/git mutation.
    this.#factsGuard(input.files);

    const branch = input.branch ?? this.#defaultBranch;

    // Branch selection strategy.
    if (this.#commitMode === 'head') {
      if (input.branch !== undefined) {
        await git.checkout({ fs: this.#fs, dir: this.#dir, ref: input.branch });
      }
    } else if (this.#commitMode === 'checkout-or-create') {
      await git.checkout({ fs: this.#fs, dir: this.#dir, ref: branch }).catch(() =>
        git.branch({ fs: this.#fs, dir: this.#dir, ref: branch, checkout: true }),
      );
    }

    // Normalize every path up-front (traversal guard) so a bad path refuses before any write.
    const staged = input.files.map((file) => {
      const repoRel = this.#normalizePaths ? normalizeRepoPath(file.path) : file.path;
      return 'delete' in file
        ? ({ repoRel, delete: true } as const)
        : ({ repoRel, bytes: file.bytes } as const);
    });

    for (const file of staged) {
      const abs = joinRepoPath(this.#dir, file.repoRel);
      if ('delete' in file) {
        await this.#fs.promises.rm(abs, { force: true });
        await git.remove({ fs: this.#fs, dir: this.#dir, filepath: file.repoRel });
      } else {
        await ensureDir(this.#fs, dirname(abs));
        await this.#fs.promises.writeFile(abs, file.bytes);
        await git.add({ fs: this.#fs, dir: this.#dir, filepath: file.repoRel });
      }
    }

    const sig = this.#commitSignature({ name: input.author.name, email: input.author.email });
    const carriesTimestamp = sig.timestamp !== undefined;

    const commitArgs = {
      fs: this.#fs,
      dir: this.#dir,
      message: input.message,
      author: sig,
      ...(carriesTimestamp ? { committer: sig } : {}),
      ...(this.#commitMode === 'head' ? {} : { ref: `refs/heads/${branch}` }),
    };
    const sha = await git.commit(commitArgs as never);

    // The dataVersion the commit produced, stamped from the RETURNED commit sha (not a re-resolve of
    // the ref): git-github's commit-oid derivation IS that sha, and the tree-based derivations read
    // the commit's tree from it. Stamped at the branch ref for the ref-based modes; at the branch it
    // committed to (current branch when none given) for git-generic's HEAD mode.
    const stampRef =
      this.#commitMode === 'head'
        ? input.branch ?? (await this.#currentBranch()) ?? 'HEAD'
        : `refs/heads/${branch}`;
    const dataVersion = await this.#dataVersionAtCommit(sha, stampRef);

    return { sha, dataVersion };
  }

  /**
   * Push `branch` (or the default) to the remote. On a non-fast-forward the behavior follows
   * {@link DataPlaneOptions.concurrencyPolicy} — `'auto-rebase'` (default) replays onto the advanced
   * head and retries (bounded); `'fail-safe'` refuses immediately. A REAL content conflict always
   * falls back to the host's conflict error — never a force-push. Pass `opts.force` to override.
   */
  async push(branch?: string, opts?: { force?: boolean }): Promise<void> {
    const ref = branch ?? (this.#commitMode === 'head' ? await this.#currentBranch() : this.#defaultBranch);

    // A forced push is the explicit caller-owned escape hatch: never auto-rebase around it.
    if (opts?.force) {
      const forced = await this.#rawPush(ref, true);
      if (forced.rejected) throw this.#conflictError(ref ?? 'HEAD', forced.cause);
      return;
    }

    const attempts = this.#concurrencyPolicy === 'auto-rebase' ? this.#maxRebaseRetries : 1;
    let lastCause: unknown;
    for (let attempt = 0; attempt < attempts; attempt++) {
      const result = await this.#rawPush(ref, false);
      if (!result.rejected) return; // the push landed.
      lastCause = result.cause;

      // Out of retries, or the legacy fail-safe policy: surface the conflict error, never force.
      if (this.#concurrencyPolicy !== 'auto-rebase' || attempt === attempts - 1) break;

      // Re-read the advanced remote head and replay our commit onto it. A REAL same-fact conflict
      // throws and is mapped to the conflict error below (no force-push, no data loss); a transient
      // failure also surfaces as the conflict error so we never silently drop the caller's commit.
      try {
        await this.#rebaseOnto(ref);
      } catch (err) {
        if (isRealMergeConflict(err)) break; // both sides changed the same fact → fail safe.
        throw this.#conflictError(ref ?? 'HEAD', err);
      }
    }
    throw this.#conflictError(ref ?? 'HEAD', lastCause);
  }

  /**
   * One push attempt. isomorphic-git RESOLVES on a rejected ref update (a report with `ok: false` /
   * a non-null `error`); a thrown `PushRejectedError` (or any other transport throw) is the same
   * "did not land" condition. All collapse to `{ rejected, cause }` so the retry loop treats a
   * non-fast-forward identically however it was reported. With
   * {@link DataPlaneStrategy.rethrowNonRejectPush} a non-`PushRejectedError` throw PROPAGATES instead
   * (git-generic surfaces a transport error distinctly).
   */
  async #rawPush(
    ref: string | undefined,
    force: boolean,
  ): Promise<{ rejected: boolean; cause?: unknown }> {
    try {
      const result = await git.push({
        fs: this.#fs,
        dir: this.#dir,
        http: this.#http as never,
        ...(this.#remoteUrl !== undefined ? { url: this.#remoteUrl } : {}),
        ...(ref !== undefined ? { ref } : {}),
        ...this.#remoteRef(ref),
        ...(force ? { force: true } : {}),
        ...(this.#corsProxy !== undefined ? { corsProxy: this.#corsProxy } : {}),
        onAuth: this.#onAuth,
      });
      if (result?.ok === false || result?.error) {
        return { rejected: true, cause: result.error ?? result };
      }
      return { rejected: false };
    } catch (err) {
      if (this.#rethrowNonRejectPush) {
        // git-generic: only a PushRejectedError is a rejected-ref condition; anything else propagates.
        if (isPushRejectedError(err)) return { rejected: true, cause: err };
        throw err;
      }
      // git-github/git-gitlab: every push throw is the "did not land" condition (wrapped as conflict).
      return { rejected: true, cause: err };
    }
  }

  /** The `remoteRef` fragment for a push, per {@link DataPlaneStrategy.remoteRefMode}. */
  #remoteRef(ref: string | undefined): { remoteRef?: string } {
    if (ref === undefined || this.#remoteRefMode === 'none') return {};
    return this.#remoteRefMode === 'refs/heads'
      ? { remoteRef: `refs/heads/${ref}` }
      : { remoteRef: ref };
  }

  /**
   * Replay the local tip of `ref` onto the advanced remote head (the auto-rebase step, research.md
   * D9): `fetch` the remote ref into its remote-tracking ref, then `merge` the remote head INTO the
   * local branch with `abortOnConflict: true`. A REAL content conflict makes `merge` throw a coded
   * `MergeNotSupportedError`/`MergeConflictError` and abort WITHOUT mutating the branch.
   */
  async #rebaseOnto(ref: string | undefined): Promise<void> {
    const branch = ref ?? (await this.#currentBranch());
    if (branch === undefined) {
      // No branch to rebase (detached HEAD): nothing safe to replay onto — fail safe.
      throw this.#conflictError('HEAD', undefined);
    }
    await git.fetch({
      fs: this.#fs,
      dir: this.#dir,
      http: this.#http as never,
      ...(this.#remoteUrl !== undefined ? { url: this.#remoteUrl } : {}),
      ref: branch,
      singleBranch: true,
      ...(this.#corsProxy !== undefined ? { corsProxy: this.#corsProxy } : {}),
      onAuth: this.#onAuth,
    });
    const remoteHead = await git.resolveRef({
      fs: this.#fs,
      dir: this.#dir,
      ref: `refs/remotes/origin/${branch}`,
    });
    await git.merge({
      fs: this.#fs,
      dir: this.#dir,
      ours: branch,
      theirs: remoteHead,
      fastForward: true,
      abortOnConflict: true,
      author: this.#author,
      committer: this.#author,
      message: `Ever Zero auto-rebase: integrate concurrent remote advance on '${branch}' (D9)`,
    });
  }

  /** dataVersion at a commit OID, stamped against `ref` (tree-based kinds read the commit's tree). */
  async #dataVersionAtCommit(commitOid: string, ref: string): Promise<DataVersion> {
    // commit-oid IS the sha itself — no readCommit needed (git-github derives it directly).
    if (this.#dataVersionKind === 'commit-oid') return dataVersionFromOid(ref, commitOid);
    const treeOid = await this.#treeOidAtCommit(commitOid);
    return this.#dataVersionKind === 'tree-oid'
      ? dataVersionFromTreeOid(ref, treeOid)
      : makeDataVersion(ref, treeOid);
  }

  /** The current branch name, or `undefined` on a detached HEAD. */
  async #currentBranch(): Promise<string | undefined> {
    const name = await git.currentBranch({ fs: this.#fs, dir: this.#dir, fullname: false });
    return name ?? undefined;
  }
}

// ── isomorphic-git PushRejectedError predicate (stable across duplicate library copies) ──

/** True iff `err` is isomorphic-git's `PushRejectedError` (a rejected ref update surfaced as a throw). */
function isPushRejectedError(err: unknown): boolean {
  const Ctor = (git as { Errors?: { PushRejectedError?: new (...a: never[]) => Error } }).Errors
    ?.PushRejectedError;
  if (Ctor && err instanceof Ctor) return true;
  // Fallback on the stable name (some mocks provide the namespace but not a live constructor chain).
  return (
    err != null &&
    typeof err === 'object' &&
    (err as { name?: unknown }).name === 'PushRejectedError'
  );
}

// ─────────────────────────────── small fs helpers (no extra deps) ───────────────────────────────

/**
 * Normalize a repo-relative path to forward slashes, collapse `.` segments, and REJECT any path
 * that escapes the repo root (`..`) or is absolute. Returns the cleaned repo-relative path.
 */
export function normalizeRepoPath(repoRelative: string): string {
  if (typeof repoRelative !== 'string' || repoRelative.trim() === '') {
    throw new TypeError('commit file path must be a non-empty string');
  }
  const stripped = repoRelative.replace(/\\/g, '/').replace(/^\/+/, '');
  const out: string[] = [];
  for (const seg of stripped.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      throw new TypeError(
        `refusing path '${repoRelative}': '..' would escape the data-repo working dir`,
      );
    }
    out.push(seg);
  }
  if (out.length === 0) {
    throw new TypeError(`refusing path '${repoRelative}': resolves to the repo root`);
  }
  return out.join('/');
}

/** Join a cleaned repo-relative path onto the working dir (forward-slash normalized). */
export function joinRepoPath(dir: string, repoRelative: string): string {
  const clean = repoRelative.replace(/^[/\\]+/, '');
  return `${dir.replace(/[/\\]+$/, '')}/${clean}`;
}

function dirname(p: string): string {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  return i <= 0 ? p : p.slice(0, i);
}

async function ensureDir(fs: GitFs, dir: string): Promise<void> {
  await fs.promises.mkdir(dir, { recursive: true });
}
