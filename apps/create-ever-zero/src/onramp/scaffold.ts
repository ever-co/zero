/**
 * create-ever-zero — the scaffold + in-place-init writers (FR-001..FR-007, FR-013..FR-016; D7/D8).
 *
 * Both on-ramps share one create-only writer: they only ever CREATE paths, never edit or delete a
 * pre-existing file. That discipline is what makes in-place init provably non-destructive (NFR-004)
 * and keeps scaffold output free of application code (FR-004). The single onboarding commit routes
 * through the injected `GitProvider` (D7, Principle 8); a purely-local commit is allowed when no
 * host is configured (CL-4 default).
 *
 * M2 (resolved — STAYS in create-ever-zero): this writer is the IO-bound on-ramp ENGINE and stays here;
 *   `@ever-zero/core` is IO-free by design. `scaffold` / `initInPlace` WRITE the filesystem (mkdir +
 *   create-only writeFile) and drive the injected Git seam, so they belong in this app, not in core.
 *   The shared pieces they consume DO live in `@ever-zero/core/onramp`: the typed contract
 *   (`OnRampResult` / `ScaffoldOnboardingInputs`, via `./contract.js`) and the pure `.ever/`
 *   skeleton planner (`planDotEverSkeleton*`, via `../templates/dotever.js`), so the three on-ramps
 *   share one source of truth for the contract + skeleton (D10) while the writer stays single-homed.
 */

import { lstat, mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { ROOT_CONFIG_NAME } from "./config-names.js";
import type { OnRampResult, ScaffoldOnboardingInputs } from "./contract.js";
import { emitEverYml } from "./ever-yml.js";
import { planDotEverSkeleton, planDotEverSkeletonInPlace } from "../templates/dotever.js";
import type { PlannedFile } from "../templates/dotever.js";
import { resolveSeed } from "../seed/index.js";
import { defaultGitProvider } from "../git/provider.js";
import type { CommitCapableGitProvider } from "../git/provider.js";

/** Injectable dependencies (the Git seam + a clock), defaulted for the common path. */
export interface OnRampDeps {
  git?: CommitCapableGitProvider;
  author?: { name: string; email: string };
}

/** The commit author used when none is injected. Exported so callers can mirror it if needed. */
export const DEFAULT_AUTHOR: Readonly<{ name: string; email: string }> = {
  name: "Ever Zero",
  email: "noreply@zero.ever.co",
};

/** Only a missing entry is free. Propagate permission and other filesystem errors. */
async function entryAt(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/**
 * Resolve a planned file's repo-relative path to an absolute path and assert it stays INSIDE the
 * repo root (defense-in-depth against a `..`/absolute path smuggled in via a seed source). Returns
 * the safe absolute path.
 */
function resolveInsideRoot(root: string, relPath: string): string {
  const abs = resolve(root, relPath);
  const rootWithSep = root.endsWith(sep) ? root : root + sep;
  // Defense-in-depth (NFR-004): unreachable via the public API. Planned files come only from internal
  // planners (planDotEverSkeleton*, ROOT_CONFIG_NAME) and resolveSeed, whose paths are
  // `posix.join(repoSubdir, ...dirNames, name)` — directory names can never be `..` and an absolute
  // path can never be smuggled in, so no caller-supplied input can make `abs` escape `root`.
  // `writeAndCommit`/`writeNew`/`resolveInsideRoot` are not exported, so there is no external path.
  /* v8 ignore next 4 -- defensive escape guard; see the comment above (no public input can trigger it). */
  if (abs === root || !abs.startsWith(rootWithSep)) {
    throw new Error(
      `Refusing to write outside the repo root: "${relPath}" escapes "${root}" (NFR-004).`,
    );
  }
  return abs;
}

/** A late seed conflict must not leave a new ever.yml or an empty Git repo behind. */
async function checkDestinations(root: string, files: PlannedFile[]): Promise<void> {
  const checked = new Set([root]);
  async function checkDirectory(path: string): Promise<void> {
    if (checked.has(path)) return;
    await checkDirectory(dirname(path));
    const entry = await entryAt(path);
    if (entry && !entry.isDirectory()) {
      throw new Error(`Cannot create project files. Expected a directory at "${path}".`);
    }
    checked.add(path);
  }
  for (const file of files) {
    const abs = resolveInsideRoot(root, file.path);
    await checkDirectory(dirname(abs));
    if (await entryAt(abs)) {
      throw new Error(`Refusing to overwrite existing path "${file.path}".`);
    }
  }
}

async function writeNew(root: string, file: PlannedFile): Promise<string> {
  const abs = resolveInsideRoot(root, file.path);
  await mkdir(dirname(abs), { recursive: true });
  // Another process may have created this file after the initial check.
  await writeFile(abs, file.contents, { encoding: "utf8", flag: "wx" });
  return abs;
}

/** Shared write+commit core for both on-ramps. */
async function writeAndCommit(
  root: string,
  files: PlannedFile[],
  message: string,
  deps: OnRampDeps,
): Promise<OnRampResult> {
  const git = deps.git ?? defaultGitProvider;
  const author = deps.author ?? DEFAULT_AUTHOR;

  // Fail fast on a self-inconsistent plan: two planned files targeting the same path would make the
  // create-only writer's second write throw mid-run (after the first was already created). Catching
  // it up front keeps the on-ramp all-or-nothing before any I/O.
  const seen = new Set<string>();
  for (const file of files) {
    // Defense-in-depth: unreachable via the public API. The three plan sources occupy disjoint path
    // namespaces — `ever.yml` at the root, the skeleton under `.ever/`, and the seed under
    // `docs/`/`about/` — so two planned files can never share a path. `writeAndCommit` is not exported,
    // so no external caller can hand in a colliding plan.
    if (seen.has(file.path)) {
      /* v8 ignore next -- defensive duplicate-plan guard; see the comment above (no public input triggers it). */
      throw new Error(`Duplicate planned file path "${file.path}" — the scaffold plan is inconsistent.`);
    }
    seen.add(file.path);
  }

  await checkDestinations(root, files);
  await git.init(root); // idempotent; never creates a NEW repository if one exists (FR-015)

  const createdPaths: string[] = [];
  for (const file of files) {
    createdPaths.push(await writeNew(root, file));
  }

  await git.commit({
    dir: root,
    add: files.map((f) => f.path),
    message,
    author,
  });

  return {
    root,
    createdPaths,
    committed: true,
    configPath: join(root, ROOT_CONFIG_NAME),
  };
}

/**
 * FR-001..FR-007: scaffold a NEW data repo (`ever.yml` + `.ever/` + optional seed content), then
 * commit. Used by `npx create-ever-zero` and by bare `0` in an empty dir (FR-009).
 *
 * The target directory is `<cwd>/<name>` unless `targetDir` is given (bare `0` scaffolds in place).
 *
 * CL-2: a second scaffold refuses existing destinations before initializing Git.
 * TODO(CL-4): offline / no Git host — a purely-local commit is allowed (isomorphic-git needs no
 *   remote); remote creation defers to `0 link` (research.md CL-4).
 */
export async function scaffold(
  inputs: ScaffoldOnboardingInputs,
  opts: { targetDir?: string } & OnRampDeps = {},
): Promise<OnRampResult> {
  // A blank name would resolve the target to the bare cwd (silently scaffolding in place) and emit
  // an invalid `site.name`. Fail fast with a clear message unless an explicit targetDir is given.
  if (opts.targetDir === undefined && inputs.name.trim().length === 0) {
    throw new Error("A non-empty project name is required to scaffold a new repo (FR-001).");
  }

  const root = opts.targetDir
    ? resolve(opts.targetDir)
    : resolve(process.cwd(), inputs.name);

  const files: PlannedFile[] = [
    { path: ROOT_CONFIG_NAME, contents: emitEverYml(inputs) },
    ...planDotEverSkeleton(inputs),
    ...(await resolveSeed(inputs.seed)),
  ];

  return writeAndCommit(
    root,
    files,
    `chore(ever): scaffold ${inputs.name} — ever.yml + .ever/ (zero app code)`,
    opts,
  );
}

/**
 * FR-013..FR-016, NFR-004: add ONLY `.ever/` + a root `ever.yml` to the CURRENT repo. Never edits
 * or deletes any existing file; never creates a NEW repository (FR-014/FR-015). Invoked by `0 init`
 * (FR-017) and by the detected-app "init in place" choice.
 *
 * The site name defaults to the directory's basename; the Git host/model are recorded as generic
 * tokens (the user can refine them later through the console).
 */
export async function initInPlace(
  cwd: string,
  opts: { siteName?: string } & OnRampDeps = {},
): Promise<OnRampResult> {
  const root = resolve(cwd);
  // Fall back to a stable placeholder when the basename is empty (e.g. a filesystem root) so the
  // emitted `site.name` always satisfies the schema's `min(1)` constraint.
  const siteName = opts.siteName?.trim() || basename(root) || "ever-site";

  const inputs: ScaffoldOnboardingInputs = {
    name: siteName,
    seed: { kind: "blank" },
    gitHost: "generic",
    modelServing: "hosted",
  };

  const files: PlannedFile[] = [
    { path: ROOT_CONFIG_NAME, contents: emitEverYml(inputs) },
    ...planDotEverSkeletonInPlace(siteName),
  ];

  return writeAndCommit(
    root,
    files,
    "chore(ever): init in place — add .ever/ + ever.yml (app untouched)",
    opts,
  );
}

/** Tiny local basename to avoid importing `path.basename` separately. */
function basename(p: string): string {
  const norm = p.replace(/[\\/]+$/, "");
  const idx = Math.max(norm.lastIndexOf("/"), norm.lastIndexOf("\\"));
  return idx >= 0 ? norm.slice(idx + 1) : norm;
}
