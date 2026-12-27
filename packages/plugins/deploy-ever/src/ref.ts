/**
 * @ever-zero/deploy-ever — WHICH git ref a deploy builds (Ever One parity R151; Ever One spec 012 §4).
 *
 * Ever One builds a deployment from Git, at a ref, and gives every preview ref its own host
 * (`<project>-<ref>.sites.example`). The ref is resolved here, for PREVIEW deploys, in this order:
 *   1. the explicit `--ref` (`0 deploy --ref feature/x`, `--ref pr:42`, `--ref refs/tags/v1`, a sha);
 *   2. the CI's PR ref — on a GitHub `pull_request*` event, `GITHUB_REF` when it is
 *      `refs/pull/<n>/merge|head`, else (e.g. `pull_request_target`, where `GITHUB_REF` is the BASE
 *      branch) the PR number from the event payload (`GITHUB_EVENT_PATH`) as `refs/pull/<n>/head`;
 *      a PR event NEVER falls back to `GITHUB_HEAD_REF` (a fork's branch name is not a ref of this
 *      repo). GitLab: `refs/merge-requests/$CI_MERGE_REQUEST_IID/head`;
 *   3. the CI ref — a tag build sends `refs/tags/<t>` (`GITHUB_REF` / `CI_COMMIT_TAG`), a branch build
 *      the branch (`GITHUB_REF_NAME`, `CI_COMMIT_REF_NAME`);
 *   4. the checked-out branch (`git symbolic-ref --short HEAD`);
 *   5. none — the environment's own host (`<project>-preview.sites.example`).
 * The PR ref wins over a branch so a fork's `main` never lands on the base repo's `branch:main` preview.
 * For production (and other environments) only an explicit `--ref` is sent — it picks what to build.
 *
 * Ever One accepts only a GIT REF at build time (its stored `pr:42` / `branch:x` KEY form is refused
 * by the build task), so the key shorthands are translated: `pr:<n>` → `refs/pull/<n>/head` (GitHub)
 * or `refs/merge-requests/<n>/head` (GitLab); `branch:<b>` → `<b>`; `tag:<t>` → `refs/tags/<t>`;
 * `commit:<sha>` → `<sha>` (a FULL 40/64-hex sha — a short one is just a branch name to git). A ref
 * that `git check-ref-format` (or Ever One) would refuse is rejected before any request
 * ({@link InvalidRefError}), including `refs/remotes/…` and `refs/notes/…`, which Ever One does not build.
 */

import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";

/** Raised for a ref Ever One (and git) would refuse — reported before any request is made. */
export class InvalidRefError extends Error {
  readonly code = "invalid-ref" as const;
  constructor(readonly ref: string, readonly why: string) {
    super(`invalid ref ${JSON.stringify(ref)}: ${why}`);
    this.name = "InvalidRefError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Where a resolved ref came from (reported in the deploy result). */
export type RefSource = "flag" | "ci-pr" | "ci-branch" | "git" | "none";

/** A resolved ref: the git ref to send (or none), and where it came from. */
export interface ResolvedRef {
  readonly ref?: string;
  readonly source: RefSource;
}

/** The project's Git host, which decides how `pr:<n>` is spelled. */
export type RefProvider = "github" | "gitlab" | (string & {});

/**
 * Check a ref the way `git check-ref-format` (and Ever One's ref parser) would: no leading `-` or
 * `/`, no `..`, `@{`, `//`, control characters, spaces or any of `~^:?*[\`; no trailing `/`, `.` or
 * `.lock`; no path component starting with `.`; at most 255 bytes. A 40/64-hex sha is always fine.
 */
export function assertValidRef(ref: string): void {
  if (ref.length === 0) throw new InvalidRefError(ref, "empty");
  if (/^[0-9a-f]{40}$|^[0-9a-f]{64}$/i.test(ref)) return;
  if (Buffer.byteLength(ref) > 255) throw new InvalidRefError(ref, "longer than 255 bytes");
  if (ref.startsWith("-")) throw new InvalidRefError(ref, "starts with '-'");
  if (ref.startsWith("/") || ref.endsWith("/")) throw new InvalidRefError(ref, "starts or ends with '/'");
  if (ref.endsWith(".") || ref.endsWith(".lock")) throw new InvalidRefError(ref, "ends with '.' or '.lock'");
  if (ref.includes("..") || ref.includes("@{") || ref.includes("//")) {
    throw new InvalidRefError(ref, "contains '..', '@{' or '//'");
  }
  if (/[\x00-\x20\x7f~^:?*[\\]/.test(ref)) throw new InvalidRefError(ref, "contains a space, control or ~^:?*[\\ character");
  if (ref === "@") throw new InvalidRefError(ref, "is '@'");
  if (ref.split("/").some((part) => part.startsWith(".") || part.endsWith(".lock"))) {
    throw new InvalidRefError(ref, "a path component starts with '.' or ends with '.lock'");
  }
  if (ref.startsWith("refs/") && !/^refs\/(heads|tags|pull|merge-requests)\//.test(ref)) {
    throw new InvalidRefError(ref, "only refs/heads, refs/tags, refs/pull and refs/merge-requests can be deployed");
  }
}

/**
 * Translate the operator's ref (or an Ever One key shorthand) into the git ref Ever One builds, and
 * validate it. `pr:<n>` needs the project's Git host to pick GitHub's or GitLab's spelling.
 */
export function toGitRef(input: string, provider: RefProvider = "github"): string {
  const ref = input.trim();
  const key = /^(pr|branch|tag|commit):(.+)$/.exec(ref);
  let out = ref;
  if (key) {
    const [, kind, rest] = key as unknown as [string, string, string];
    if (kind === "pr") {
      if (!/^[1-9][0-9]{0,9}$/.test(rest)) throw new InvalidRefError(ref, "pr:<n> needs a positive number");
      out = provider === "gitlab" ? `refs/merge-requests/${rest}/head` : `refs/pull/${rest}/head`;
    } else if (kind === "branch") {
      out = rest;
    } else if (kind === "tag") {
      out = `refs/tags/${rest}`;
    } else {
      if (!/^[0-9a-f]{40}$|^[0-9a-f]{64}$/i.test(rest)) throw new InvalidRefError(ref, "commit:<sha> needs a 40 or 64 hex sha");
      out = rest;
    }
  }
  assertValidRef(out);
  return out;
}

/** Inputs to {@link resolveDeployRef}. */
export interface ResolveDeployRefInput {
  /** The explicit `--ref`, if any. */
  readonly flag?: string | undefined;
  /** The environment being deployed (`preview` resolves the CI/git fallbacks; others only the flag). */
  readonly environment: string;
  /** The CI environment (default `process.env`). */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** The project's Git host (decides `pr:<n>`). */
  readonly provider?: RefProvider;
  /** Read the checked-out branch (default: `git symbolic-ref --short HEAD` in `cwd`; `undefined` when detached/not a repo). */
  readonly currentBranch?: () => Promise<string | undefined>;
  /** Read the GitHub event payload (default: the JSON at `GITHUB_EVENT_PATH`; `undefined` when unreadable). */
  readonly readEventPayload?: (path: string) => Promise<unknown>;
}

/** The JSON at `path`, or `undefined` (missing/unreadable/not JSON). */
async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as unknown;
  } catch {
    return undefined;
  }
}

/** Non-empty trimmed value, else undefined. */
function val(v: string | undefined): string | undefined {
  const t = v?.trim();
  return t !== undefined && t.length > 0 ? t : undefined;
}

/** Resolve the ref a deploy builds (see the module doc for the order). Throws {@link InvalidRefError}. */
export async function resolveDeployRef(input: ResolveDeployRefInput): Promise<ResolvedRef> {
  const flag = val(input.flag);
  if (flag !== undefined) return { ref: toGitRef(flag, input.provider), source: "flag" };
  if (input.environment !== "preview") return { source: "none" };

  const env = input.env ?? process.env;
  // (2) the CI's PR ref
  const ghEvent = val(env["GITHUB_EVENT_NAME"]);
  const ghRef = val(env["GITHUB_REF"]);
  if (ghEvent?.startsWith("pull_request")) {
    if (ghRef !== undefined && /^refs\/pull\/\d+\/(merge|head)$/.test(ghRef)) {
      return { ref: toGitRef(ghRef), source: "ci-pr" };
    }
    // `pull_request_target` (where fork PRs get secrets): GITHUB_REF is the BASE branch — read the
    // PR number from the event payload. Never fall back to GITHUB_HEAD_REF (the fork's branch name).
    const eventPath = val(env["GITHUB_EVENT_PATH"]);
    const payload = eventPath !== undefined ? await (input.readEventPayload ?? readJson)(eventPath) : undefined;
    const p = payload as { pull_request?: { number?: unknown }; number?: unknown } | undefined;
    const n = p?.pull_request?.number ?? p?.number;
    if (typeof n === "number" && Number.isInteger(n) && n > 0) {
      return { ref: toGitRef(`refs/pull/${n}/head`), source: "ci-pr" };
    }
    return { source: "none" }; // a PR build whose number is unknown deploys the env alias, never a guessed branch
  }
  const mrIid = val(env["CI_MERGE_REQUEST_IID"]);
  if (mrIid !== undefined && /^\d+$/.test(mrIid)) {
    return { ref: toGitRef(`refs/merge-requests/${mrIid}/head`), source: "ci-pr" };
  }
  // (3) the CI ref: a tag build is a tag, never a branch of the same name
  if (ghRef !== undefined && ghRef.startsWith("refs/tags/")) return { ref: toGitRef(ghRef), source: "ci-branch" };
  const glTag = val(env["CI_COMMIT_TAG"]);
  if (glTag !== undefined) return { ref: toGitRef(`refs/tags/${glTag}`), source: "ci-branch" };
  const ciBranch = val(env["GITHUB_REF_NAME"]) ?? val(env["CI_COMMIT_REF_NAME"]);
  if (ciBranch !== undefined) return { ref: toGitRef(ciBranch), source: "ci-branch" };
  // (4) the checked-out branch
  const branch = val(await (input.currentBranch ?? (() => Promise.resolve(undefined)))());
  if (branch !== undefined) return { ref: toGitRef(branch), source: "git" };
  // (5) none — the environment's own host
  return { source: "none" };
}

/** `git symbolic-ref --short HEAD` in `cwd`, or `undefined` (detached HEAD, not a repo, no git). */
export function gitCurrentBranch(cwd: string): () => Promise<string | undefined> {
  return () =>
    new Promise((resolve) => {
      execFile("git", ["symbolic-ref", "--quiet", "--short", "HEAD"], { cwd, timeout: 5_000, windowsHide: true }, (err, stdout) => {
        resolve(err ? undefined : String(stdout).trim() || undefined);
      });
    });
}
