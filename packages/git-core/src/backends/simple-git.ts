/**
 * @ever-zero/git-core — the OPTIONAL `simple-git` (native-git-binary) data-plane backend (008 T061 extra).
 *
 * The isomorphic-git backend (../data-plane.ts) is the pure-JS DEFAULT that runs everywhere with no
 * `git` binary. Where a native `git` binary IS available, this backend drives the SAME data-plane
 * surface (clone / pull / readTree / readBlob / branch / commit / push / dataVersion) through the
 * `simple-git` package, which can be materially faster on large repos. It is an OPTIONAL
 * peerDependency, loaded LAZILY via a variable-specifier dynamic import (`const s = 'simple-git';
 * await import(s)`) so the package typechecks and the always-run test suite stays green WITHOUT
 * `simple-git` installed. Selected only when `EVER_GIT_BACKEND=simple-git` AND the package resolves
 * (see ./select.ts); isomorphic-git remains the default.
 *
 * The backend-PARITY guarantee (Edge Case, plan §Complexity) — identical tree-oid / dataVersion /
 * commit results across backends for the same content — is proven by ../../test/backend-parity.test.ts
 * (gated on `simple-git` availability so it skips green when the peer dep is absent).
 */

import { spawnSync } from 'node:child_process';
import * as nodeFs from 'node:fs';
import { join } from 'node:path';

import type { CommitInput, CommitResult, DataVersion, GitAuth, RepoTree, TreeEntry } from '../contract.js';
import { dataVersionFromOid } from '../data-version.js';
import { assertFactsOnly, type FactPathLike } from '../facts.js';
import { normalizeRepoPath } from '../data-plane.js';

/**
 * The minimal `simple-git` surface this backend uses. Declared locally (NOT imported from the
 * package) so the module typechecks without the optional peer dep installed. The dynamic import at
 * runtime returns the real client; we structurally type it to this subset.
 */
interface SimpleGit {
  clone(repo: string, localPath: string, options?: string[]): Promise<unknown>;
  cwd(dir: string): SimpleGit;
  pull(remote?: string, branch?: string): Promise<unknown>;
  fetch(remote?: string, branch?: string): Promise<unknown>;
  add(files: string | string[]): Promise<unknown>;
  rm(files: string | string[]): Promise<unknown>;
  commit(message: string, options?: Record<string, unknown>): Promise<{ commit: string }>;
  push(remote?: string, branch?: string, options?: string[]): Promise<unknown>;
  checkoutLocalBranch(name: string): Promise<unknown>;
  checkoutBranch(name: string, start: string): Promise<unknown>;
  checkout(what: string): Promise<unknown>;
  revparse(args: string[]): Promise<string>;
  raw(args: string[]): Promise<string>;
}

type SimpleGitFactory = (baseDir?: string) => SimpleGit;

/**
 * Lazily import `simple-git` via a VARIABLE specifier so the bundler/type checker does not require it
 * to be present (it is an optional peerDependency). Returns the default-exported factory, or throws
 * an actionable error if the package is not installed.
 */
export async function loadSimpleGit(): Promise<SimpleGitFactory> {
  // A variable specifier keeps this out of static module resolution (typecheck passes without it).
  const spec = 'simple-git';
  let mod: unknown;
  try {
    mod = await import(spec);
  } catch (err) {
    throw new Error(
      `@ever-zero/git-core: the 'simple-git' backend was requested but the package is not installed. ` +
        `Add it (pnpm add simple-git) or unset EVER_GIT_BACKEND to use the default isomorphic-git ` +
        `backend.`,
      err instanceof Error ? { cause: err } : undefined,
    );
  }
  const factory = (mod as { default?: SimpleGitFactory }).default ?? (mod as SimpleGitFactory);
  if (typeof factory !== 'function') {
    throw new Error("@ever-zero/git-core: 'simple-git' did not export a usable factory function.");
  }
  return factory;
}

/** True iff a `simple-git` client can be constructed here (the package resolves + a git binary exists). */
export async function simpleGitAvailable(): Promise<boolean> {
  try {
    await loadSimpleGit();
  } catch {
    return false;
  }
  // simple-git needs the native `git` binary; probe it so selection never picks an unusable backend.
  try {
    return spawnSync('git', ['--version'], { encoding: 'utf8' }).error == null;
  } catch {
    return false;
  }
}

/** Options for {@link SimpleGitDataPlane} — a subset of the isomorphic backend's, native-git focused. */
export interface SimpleGitDataPlaneOptions {
  readonly auth: GitAuth;
  readonly dir: string;
  readonly defaultBranch?: string;
  readonly url?: string;
  readonly author?: { readonly name: string; readonly email: string };
  /** The facts-only guard (default: the canonical `assertFactsOnly`). */
  readonly factsGuard?: (files: readonly FactPathLike[]) => void;
}

/**
 * A data-plane backed by the native `git` binary via `simple-git`. Implements the same surface as the
 * isomorphic {@link import('../data-plane.js').IsomorphicDataPlane} and derives `dataVersion` from the
 * resolved commit OID (`dataVersionFromOid`) so parity with the isomorphic `'commit-oid'` derivation
 * holds for the same content.
 */
export class SimpleGitDataPlane {
  readonly #auth: GitAuth;
  readonly #dir: string;
  readonly #defaultBranch: string;
  readonly #author: { name: string; email: string };
  readonly #factsGuard: (files: readonly FactPathLike[]) => void;
  #url: string | undefined;
  #git: SimpleGit | undefined;

  constructor(opts: SimpleGitDataPlaneOptions) {
    this.#auth = opts.auth;
    this.#dir = opts.dir;
    this.#defaultBranch = opts.defaultBranch ?? 'main';
    this.#author = opts.author
      ? { name: opts.author.name, email: opts.author.email }
      : { name: 'ever', email: 'ever@localhost' };
    this.#factsGuard = opts.factsGuard ?? assertFactsOnly;
    this.#url = opts.url;
  }

  /** Resolve (once) the `simple-git` client rooted at the working dir. */
  async #client(): Promise<SimpleGit> {
    if (this.#git) return this.#git;
    const factory = await loadSimpleGit();
    this.#git = factory(this.#dir);
    return this.#git;
  }

  /** Fold the by-reference HTTPS credential into an authenticated remote URL for the binary. */
  #authedUrl(url: string): string {
    try {
      const { username, password } = this.#auth.https();
      const u = new URL(url);
      u.username = encodeURIComponent(username);
      u.password = encodeURIComponent(password);
      return u.toString();
    } catch {
      return url; // anonymous / non-HTTP remote — pass through unchanged.
    }
  }

  async clone(url?: string, ref?: string): Promise<void> {
    const remote = url ?? this.#url;
    if (remote === undefined) throw new Error('simple-git clone: no remote URL configured');
    this.#url = remote;
    const factory = await loadSimpleGit();
    const root = factory();
    const branch = ref ?? this.#defaultBranch;
    await root.clone(this.#authedUrl(remote), this.#dir, ['--branch', branch]);
    this.#git = factory(this.#dir);
  }

  async pull(ref?: string): Promise<void> {
    const g = await this.#client();
    await g.pull('origin', ref ?? this.#defaultBranch);
  }

  async dataVersion(ref: string): Promise<DataVersion> {
    const g = await this.#client();
    const oid = (await g.revparse([ref])).trim();
    return dataVersionFromOid(ref, oid);
  }

  async readTree(ref: string, path?: string): Promise<RepoTree> {
    const g = await this.#client();
    const version = await this.dataVersion(ref);
    const spec = path ? `${ref}:${path.replace(/\/$/, '')}` : `${ref}:`;
    const raw = await g.raw(['ls-tree', spec]);
    const prefix = path ? `${path.replace(/\/$/, '')}/` : '';
    const entries: TreeEntry[] = raw
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0)
      .map((line): TreeEntry => {
        // `<mode> <type> <oid>\t<name>`
        const [meta, name = ''] = line.split('\t');
        const [mode = '', type = '', oid = ''] = meta!.split(/\s+/);
        return {
          path: `${prefix}${name}`,
          type: type === 'tree' ? 'tree' : 'blob',
          oid,
          mode,
        };
      });
    return { ref, entries, dataVersion: version };
  }

  async readBlob(ref: string, path: string): Promise<Blob> {
    const g = await this.#client();
    // `git show <ref>:<path>` writes raw bytes to stdout; simple-git returns a string, so read via fs
    // after a checkout would lose determinism — instead use `git cat-file` through raw and re-encode.
    const content = await g.raw(['show', `${ref}:${path}`]);
    return { path, bytes: new TextEncoder().encode(content) };
  }

  async branch(name: string, from?: string): Promise<void> {
    const g = await this.#client();
    if (from !== undefined) {
      await g.checkoutBranch(name, from);
    } else {
      await g.checkoutLocalBranch(name);
    }
  }

  async commit(input: CommitInput): Promise<CommitResult> {
    this.#factsGuard(input.files);
    const g = await this.#client();
    const branch = input.branch ?? this.#defaultBranch;
    await g.checkout(branch).catch(() => g.checkoutLocalBranch(branch));

    for (const file of input.files) {
      const repoRel = normalizeRepoPath(file.path);
      const abs = join(this.#dir, repoRel);
      if ('delete' in file) {
        await nodeFs.promises.rm(abs, { force: true });
        await g.rm(repoRel);
      } else {
        await nodeFs.promises.mkdir(abs.slice(0, Math.max(abs.lastIndexOf('/'), abs.lastIndexOf('\\'))), {
          recursive: true,
        });
        await nodeFs.promises.writeFile(abs, file.bytes);
        await g.add(repoRel);
      }
    }

    const { commit } = await g.commit(input.message, {
      '--author': `${input.author.name} <${input.author.email}>`,
    });
    const oid = (await g.revparse(['HEAD'])).trim();
    return { sha: oid || commit, dataVersion: dataVersionFromOid(`refs/heads/${branch}`, oid || commit) };
  }

  async push(branch?: string, opts?: { force?: boolean }): Promise<void> {
    const g = await this.#client();
    const ref = branch ?? this.#defaultBranch;
    await g.push('origin', ref, opts?.force ? ['--force'] : []);
  }
}

// Re-declare Blob locally to keep the import list minimal (the shape is tiny + stable).
interface Blob {
  readonly path: string;
  readonly bytes: Uint8Array;
}
