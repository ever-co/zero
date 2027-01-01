/**
 * create-ever-zero — the GitProvider commit seam (D7, Principle 8; Appendix L.4).
 *
 * The on-ramp's `init` + single commit route through a GitProvider rather than shelling out to
 * system `git`, so the Git host stays swappable and the path is edge-portable. The foundation's
 * `@ever-zero/plugin` `GitProvider` interface (owned by @ever-zero/core since D8) exposes only an optional
 * `resolveRef` — the LOOSE structural placeholder a `GitProviderRef` is typed against
 * (lifecycle/index.ts). This feature additionally needs local `init` + `commit`, so we model that as
 * a small `CommitCapableGitProvider` that EXTENDS the foundation interface — a provider that
 * satisfies this also satisfies `GitProviderRef` — backed by **isomorphic-git** (Appendix L.4).
 *
 * DIVERGENCE: core owns the LOOSE `GitProvider {resolveRef?}` base; this extension is a RICHER
 *   contract (init / isRepo / commit / remotes). Whether `@ever-zero/core` should widen the canonical
 *   `GitProvider` to carry init/commit (so this local extension can drop) or keep the loose
 *   placeholder (this richer contract structurally extending it where it is used) is a deliberate
 *   design decision — NOT a behavior-neutral
 *   collapse. Default keeps the loose base. The seam (one swappable provider, no shell-out) is
 *   unchanged either way.
 */

import type { GitProvider } from "@ever-zero/plugin";
import type { Walker, WalkerEntry } from "isomorphic-git";

/** A local commit, captured as data so the provider stays vendor-agnostic. */
export interface CommitRequest {
  /** Working-tree root that becomes the repo. */
  dir: string;
  /** Paths (relative to `dir`) to stage; if omitted, the whole tree is staged. */
  add?: string[];
  message: string;
  author: { name: string; email: string };
}

/** The Git capability this feature needs: local init + a single staged commit. */
export interface CommitCapableGitProvider extends GitProvider {
  /** Initialize a repository at `dir` if one does not already exist. Idempotent. */
  init(dir: string): Promise<void>;
  /** True if `dir` is already inside a Git working tree. */
  isRepo(dir: string): Promise<boolean>;
  /** Stage the requested paths and create one commit; returns the new commit sha. */
  commit(req: CommitRequest): Promise<string>;
  /** List configured remotes for `dir` (used to assert "no new repository", FR-015). */
  remotes(dir: string): Promise<string[]>;
}

/**
 * The minimal slice of isomorphic-git's API this provider calls. We type it locally (rather than
 * trusting the dynamic-import inferred shape) so our call sites are checked against a known surface
 * and `fs` mismatches don't leak in. The real functions accept Node's `fs` module as `fs`.
 * Imported lazily inside each method so the module graph stays side-effect-free at import time.
 *
 * The provider and staged-work tests exercise these calls against local repositories.
 */
interface IsoGit {
  TREE(): Walker;
  STAGE(): Walker;
  walk(opts: {
    fs: unknown;
    dir: string;
    trees: Walker[];
    map: (path: string, entries: (WalkerEntry | null)[]) => Promise<void>;
  }): Promise<unknown>;
  init(opts: { fs: unknown; dir: string; defaultBranch?: string }): Promise<void>;
  add(opts: { fs: unknown; dir: string; filepath: string }): Promise<void>;
  commit(opts: {
    fs: unknown;
    dir: string;
    message: string;
    author: { name: string; email: string };
  }): Promise<string>;
  listRemotes(opts: { fs: unknown; dir: string }): Promise<Array<{ remote: string; url: string }>>;
  resolveRef(opts: { fs: unknown; dir: string; ref: string }): Promise<string>;
}

/** Memoized handle so the dynamic import + `node:fs` resolution happens at most once per process. */
let gitHandle: Promise<{ git: IsoGit; fs: unknown }> | undefined;

async function loadGit(): Promise<{ git: IsoGit; fs: unknown }> {
  // `as unknown as IsoGit` narrows the dynamically-imported module to the slice we use, so our
  // call sites are typechecked against `IsoGit` regardless of how the package's own types resolve.
  gitHandle ??= (async () => {
    const mod = (await import("isomorphic-git")) as unknown;
    const git = (mod as { default?: IsoGit }).default ?? (mod as IsoGit);
    const fs = await import("node:fs");
    return { git, fs };
  })();
  return gitHandle;
}

// git.commit includes the entire index, even when git.add names only the setup files.
// Compare just HEAD and the index. Reading the working tree would also pick up unrelated
// unstaged edits and untracked files. TREE uses an empty tree before the first commit.
async function requireCleanIndex(dir: string): Promise<void> {
  const { git, fs } = await loadGit();
  await git.walk({
    fs,
    dir,
    trees: [git.TREE(), git.STAGE()],
    async map(path, [head, staged]) {
      if (path === ".") return;
      if (head && staged) {
        if ((await head.type()) === "tree" && (await staged.type()) === "tree") return;
        if ((await head.mode()) === (await staged.mode()) && (await head.oid()) === (await staged.oid())) {
          return;
        }
      }
      throw new Error("This repository has staged changes. Commit or unstage them before running setup.");
    },
  });
}

export class IsomorphicGitProvider implements CommitCapableGitProvider {
  async init(dir: string): Promise<void> {
    const root = await this.repositoryRoot(dir);
    if (root) {
      const { resolve } = await import("node:path");
      if (root !== resolve(dir)) {
        throw new Error("Choose a project directory outside the existing Git checkout.");
      }
      await requireCleanIndex(dir);
      return;
    }
    const { git, fs } = await loadGit();
    await git.init({ fs, dir, defaultBranch: "main" });
  }

  async isRepo(dir: string): Promise<boolean> {
    return (await this.repositoryRoot(dir)) !== undefined;
  }

  private async repositoryRoot(dir: string): Promise<string | undefined> {
    // Resolve from the target, including when it does not exist yet. On Windows,
    // findRoot can return "." for an unrelated absolute path when cwd is a repo.
    const { dirname, join, resolve } = await import("node:path");
    const { lstat } = await import("node:fs/promises");
    let current = resolve(dir);
    for (;;) {
      try {
        await lstat(join(current, ".git"));
        return current;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      const parent = dirname(current);
      if (parent === current) return undefined;
      current = parent;
    }
  }

  async commit(req: CommitRequest): Promise<string> {
    // Validate the request up front so a malformed commit fails with a clear message rather than a
    // cryptic isomorphic-git error deep in the staging loop.
    if (!req.dir) throw new Error("CommitRequest.dir is required.");
    if (!req.message || req.message.trim().length === 0) {
      throw new Error("CommitRequest.message must be a non-empty commit message.");
    }
    if (!req.author?.name || !req.author?.email) {
      throw new Error("CommitRequest.author must have both a name and an email.");
    }

    const { git, fs } = await loadGit();
    const { dir, message, author } = req;

    // Stage either the explicit paths or the whole working tree.
    if (req.add && req.add.length > 0) {
      // Check again after the writer creates the files, before touching the index.
      await requireCleanIndex(dir);
      for (const filepath of req.add) {
        await git.add({ fs, dir, filepath });
      }
    } else {
      // "." stages every tracked/untracked path under `dir`.
      await git.add({ fs, dir, filepath: "." });
    }

    return git.commit({
      fs,
      dir,
      message,
      author: { name: author.name, email: author.email },
    });
  }

  async remotes(dir: string): Promise<string[]> {
    const { git, fs } = await loadGit();
    try {
      const list = await git.listRemotes({ fs, dir });
      return list.map((r) => r.remote);
    } catch {
      return [];
    }
  }

  // GitProvider.resolveRef (optional in the foundation) — wired through for completeness.
  async resolveRef(repo: string, ref: string): Promise<string> {
    const { git, fs } = await loadGit();
    return git.resolveRef({ fs, dir: repo, ref });
  }
}

/** Default singleton used by the on-ramps when no provider is injected. */
export const defaultGitProvider: CommitCapableGitProvider = new IsomorphicGitProvider();
