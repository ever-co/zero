/**
 * git-bridge — the creds-free LOCAL Git data-plane the teaching verbs commit through (§38.1; §72.1
 * "the generic SSH provider is the universal floor"; FR-019).
 *
 * A teaching intent's projected files (see ./projection.ts) land as ONE reviewable, reversible
 * commit (FR-009). The default provider is the universal floor — `@ever-zero/git-generic` over
 * isomorphic-git — bound to the LOCAL working dir with NO network and NO credential (an anonymous
 * data-plane). The same seam swaps to a host-backed GitProvider declaratively (`git: github` etc.)
 * with no code change here.
 *
 * Why this lives in the CLI and not behind the kernel registry yet: the kernel does not yet hand a
 * typed `{ fs, http, dir }` data-plane context to provider factories (see the M2 TODO in
 * `@ever-zero/git-generic`). Until that boot context exists, the CLI constructs the floor against the
 * local working dir directly — exactly the seam `@ever-zero/git-generic` exports for a host runtime to
 * build the floor (quickstart §5). The provider interface is unchanged.
 */

import { promises as fs } from "node:fs";
import * as nodeFs from "node:fs";
import * as path from "node:path";

import * as git from "isomorphic-git";
import { IsomorphicDataPlane } from "@ever-zero/git-generic";
import type { CommitFile, CommitResult, GitAuth } from "@ever-zero/git-generic";

import type { ProjectedFile } from "./projection.js";

/**
 * The minimal Git data-plane seam the teaching verbs need: apply a set of projected files as ONE
 * commit and return the real commit sha + the real unified diff of what changed. A host-backed
 * GitProvider satisfies the same shape, so the teaching path never names a concrete provider.
 */
export interface TeachingGitProvider {
  /**
   * Apply the projected files (creating/appending real Markdown / records), commit them as ONE
   * reviewable unit, and return the real commit sha plus a real file diff. Throws on a code path
   * (the facts-only gate) or a path traversal — total refusal, nothing committed (FR-022).
   */
  commitProjection(
    files: readonly ProjectedFile[],
    message: string,
    author: { name: string; email: string },
  ): Promise<{ commit: string; diff: string }>;
}

/**
 * An anonymous, no-credential {@link GitAuth}: the LOCAL floor needs no secret to commit to a local
 * repo. Every accessor throws so a path that *requires* a credential gets a clear error rather than
 * a silent empty one — but the local commit/read path never calls these (no network IO). (FR-020.)
 */
const ANONYMOUS_AUTH: GitAuth = {
  /* v8 ignore start -- defense-in-depth: the LOCAL data-plane (init/add/commit/read) does NO network
     IO, so isomorphic-git never requests a credential through these accessors on any creds-free path.
     They exist ONLY to throw loudly if a host wires a network op onto the local floor — unreachable by
     design through ever-zero-cli's public surface, so there is no real input that can exercise the throw. */
  token: () => {
    throw new Error("local git floor: no token configured (anonymous data-plane)");
  },
  webhookSecret: () => {
    throw new Error("local git floor: no webhook secret (anonymous data-plane)");
  },
  https: () => {
    throw new Error("local git floor: no https credential (anonymous data-plane)");
  },
  /* v8 ignore stop */
};

/**
 * An http client that MUST never be reached: the local data-plane (init/add/commit/read) does NO
 * network IO. If a host accidentally drives a network op through the local floor, this throws
 * loudly rather than silently attempting an unauthenticated request.
 */
const NO_NETWORK_HTTP = {
  /* v8 ignore next 3 -- defense-in-depth: the local data-plane performs zero network IO, so
     isomorphic-git never calls this http.request on any creds-free local commit/read path. It throws
     only if a host accidentally drives a network op through the local floor — unreachable by design. */
  request: async (): Promise<never> => {
    throw new Error("local git floor: network IO is not available (creds-free local data-plane)");
  },
} as unknown as ConstructorParameters<typeof IsomorphicDataPlane>[0]["http"];

/** Read a repo file as UTF-8, or `null` if it does not exist yet (the append/diff baseline). */
async function readMaybe(abs: string): Promise<string | null> {
  try {
    return await fs.readFile(abs, "utf8");
  } catch {
    return null;
  }
}

/**
 * Compose the FULL new content of a projected file from its prior content. An `append` file grows
 * (prior + a blank-line separator + the new section); a non-append file is the new text verbatim.
 */
function composeContent(prior: string | null, file: ProjectedFile): string {
  if (!file.append) return file.text.endsWith("\n") ? file.text : file.text + "\n";
  const next = file.text.endsWith("\n") ? file.text : file.text + "\n";
  if (prior === null || prior === "") return next;
  const sep = prior.endsWith("\n") ? "\n" : "\n\n";
  return prior + sep + next;
}

/**
 * Build a REAL, minimal unified diff between the prior and next content of one file. This is the
 * reviewable artifact a teaching verb surfaces: it shows exactly which lines the commit added (an
 * append-only teaching write only ever adds lines on top of the prior file).
 */
function unifiedDiff(repoPath: string, prior: string | null, next: string): string {
  const oldLabel = prior === null ? "/dev/null" : `a/${repoPath}`;
  const lines: string[] = [`--- ${oldLabel}`, `+++ b/${repoPath}`];
  const priorLines = prior === null || prior === "" ? [] : prior.replace(/\n$/, "").split("\n");
  const nextLines = next.replace(/\n$/, "").split("\n");
  // The teaching projection only appends, so the diff is: context (unchanged prefix) + added tail.
  const common = priorLines.length;
  lines.push(`@@ -1,${priorLines.length} +1,${nextLines.length} @@`);
  for (const l of priorLines) lines.push(` ${l}`);
  for (const l of nextLines.slice(common)) lines.push(`+${l}`);
  return lines.join("\n") + "\n";
}

/**
 * The LOCAL universal-floor GitProvider for teaching writes. Ensures a git repo exists at `cwd`
 * (initializing one if absent — a fresh `0 init` data repo), then commits projected files through
 * the `@ever-zero/git-generic` `IsomorphicDataPlane`.
 */
export class LocalGitProvider implements TeachingGitProvider {
  constructor(private readonly cwd: string) {}

  /** Ensure `cwd` is a git repo (init with default branch `main` if `.git` is absent). */
  private async ensureRepo(): Promise<void> {
    try {
      await fs.access(path.join(this.cwd, ".git"));
    } catch {
      await git.init({ fs: nodeFs, dir: this.cwd, defaultBranch: "main" });
    }
  }

  async commitProjection(
    files: readonly ProjectedFile[],
    message: string,
    author: { name: string; email: string },
  ): Promise<{ commit: string; diff: string }> {
    await this.ensureRepo();

    // Compose each file's FULL next content from its prior content (append grows; skill replaces),
    // capturing the prior text for a real diff. The bytes are what the data-plane commits.
    const encoder = new TextEncoder();
    const diffs: string[] = [];
    const commitFiles: CommitFile[] = [];
    for (const file of files) {
      const abs = path.join(this.cwd, file.path);
      const prior = await readMaybe(abs);
      const next = composeContent(prior, file);
      diffs.push(unifiedDiff(file.path, prior, next));
      commitFiles.push({ path: file.path, bytes: encoder.encode(next) });
    }

    const plane = new IsomorphicDataPlane({
      dir: this.cwd,
      fs: nodeFs,
      http: NO_NETWORK_HTTP,
      auth: ANONYMOUS_AUTH,
      author,
    });

    // ONE commit for the whole projection (FR-009). The facts-only gate runs inside commit() and
    // refuses a code path BEFORE staging anything (FR-022); the projection only ever emits facts.
    const result: CommitResult = await plane.commit({ files: commitFiles, message, author });

    return { commit: result.sha, diff: diffs.join("\n") };
  }
}

/** Resolve the teaching GitProvider for a repo: the local universal floor unless one is injected. */
export function resolveTeachingGit(cwd: string, injected?: TeachingGitProvider): TeachingGitProvider {
  return injected ?? new LocalGitProvider(cwd);
}
