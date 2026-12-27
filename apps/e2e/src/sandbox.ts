/**
 * @ever-zero/e2e — ephemeral `fixture://…` sandbox (FR-011, NFR-006, constitution P4).
 *
 * A trajectory task runs inside a THROWAWAY data-repo tree: the runner sees only `sandbox.cwd`, a
 * fresh directory under the OS temp dir seeded from `apps/e2e/fixtures/<name>/`. `dispose()` removes
 * it. No production repo/DB/credentials are ever reachable — the sandbox holds no tokens and points
 * at no remote. This is the isolation boundary the trajectory harness depends on.
 */

import { cp, mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The `fixture://` URI scheme every {@link Sandbox.fixture} uses (FR-011). */
export const FIXTURE_SCHEME = "fixture://" as const;

/** The default prefix for the OS-temp-dir sandbox root (`mkdtemp` appends random chars). */
export const DEFAULT_SANDBOX_PREFIX = "ever-e2e-" as const;

/**
 * A content-addressed snapshot of the sandbox file tree: every repo-relative path → a hash of its
 * bytes. Diffing two snapshots yields the exact set of paths an agent ADDED, MODIFIED, or DELETED —
 * the REAL `filesTouched` actual the budget gate bounds (FR-012, AS-9). Deterministic + creds-free.
 */
export type FileTreeSnapshot = ReadonlyMap<string, string>;

/**
 * An ephemeral sandbox. Mirrors `contracts/trajectory.contract.ts` `Sandbox`: a `fixture` ref, a
 * throwaway `cwd`, and `dispose()`. Disposed after the run unless `--keep-sandbox` (FR-011).
 *
 * `snapshot()`/`diffSince()` let the runner record the REAL files the agent touched by diffing the
 * tree before vs after `runAgent` — additive (existing callers ignore them; the contract's three
 * fields are unchanged).
 */
export interface Sandbox {
  /** The fixture ref this sandbox was seeded from, e.g. "fixture://acme-careers". */
  readonly fixture: string;
  /** Throwaway fs path — the ONLY tree the runner may touch; disposed after the run. */
  readonly cwd: string;
  /**
   * Capture a content-addressed snapshot of the current file tree (repo-relative path → byte hash).
   * Take one BEFORE driving the agent and one after; {@link diffSince} reports the changed paths.
   * Skips `.git/` and `node_modules/` (churn that is not the agent's authored work).
   */
  snapshot(): Promise<FileTreeSnapshot>;
  /**
   * The repo-relative paths that changed since `base` — added, modified (different hash), or deleted.
   * Sorted + deduped. An empty array ⇒ the agent touched nothing. This is the `filesTouched` actual.
   */
  diffSince(base: FileTreeSnapshot): Promise<string[]>;
  /** Remove the throwaway tree (ephemeral; FR-011). Idempotent. */
  dispose(): Promise<void>;
}

/** Dirs whose churn is never the agent's authored work — excluded from the file-tree snapshot. */
const SNAPSHOT_IGNORED_DIRS = new Set([".git", "node_modules"]);

/**
 * Walk `root` and hash every file's bytes into a repo-relative path → hash map. Pure read; tolerates
 * a missing root (→ empty map). Used by {@link Sandbox.snapshot} to capture the tree before/after a run.
 */
export async function snapshotTree(root: string): Promise<FileTreeSnapshot> {
  const out = new Map<string, string>();
  async function walk(dir: string): Promise<void> {
    let entries: import("node:fs").Dirent[];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return; // a missing/unreadable dir contributes nothing.
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (SNAPSHOT_IGNORED_DIRS.has(entry.name)) continue;
        await walk(join(dir, entry.name));
      } else if (entry.isFile()) {
        const abs = join(dir, entry.name);
        try {
          const bytes = await readFile(abs);
          const rel = relative(root, abs).replace(/\\/g, "/");
          out.set(rel, createHash("sha256").update(bytes).digest("hex"));
        } catch {
          /* a file that vanished mid-walk is simply absent from the snapshot. */
        }
      }
    }
  }
  await walk(root);
  return out;
}

/**
 * The repo-relative paths that differ between two file-tree snapshots: present-only-in-after (ADDED),
 * present-in-both-with-different-hash (MODIFIED), and present-only-in-before (DELETED). Sorted + unique.
 * The COUNT of this set is what the `filesTouched` budget ceiling bounds (FR-010/012, AS-9).
 */
export function diffTrees(before: FileTreeSnapshot, after: FileTreeSnapshot): string[] {
  const changed = new Set<string>();
  for (const [path, hash] of after) {
    if (before.get(path) !== hash) changed.add(path); // added or modified
  }
  for (const path of before.keys()) {
    if (!after.has(path)) changed.add(path); // deleted
  }
  return [...changed].sort();
}

/** Options for {@link openSandbox}; every field defaults to the current behavior. */
export interface OpenSandboxOptions {
  /**
   * The `mkdtemp` prefix for the throwaway root (default {@link DEFAULT_SANDBOX_PREFIX}). Useful for
   * tagging concurrent runs so leftover temp dirs are attributable; the path stays under the OS temp
   * dir regardless (NFR-006).
   */
  readonly prefix?: string;
  /**
   * When `true`, throw if the named fixture tree does not exist on disk instead of seeding an EMPTY
   * sandbox. Default `false` preserves the current lenient behavior (a missing fixture yields an
   * empty throwaway tree), so existing callers are unaffected; CI can opt into the strict check to
   * catch a typo'd `fixture://` name early.
   */
  readonly requireFixture?: boolean;
}

/** Where the framework-owned fixture repos live (`apps/e2e/fixtures/`). */
function fixturesRoot(): string {
  // src/sandbox.ts → ../../fixtures relative to this module (works under tsx/dist alike).
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, "..", "fixtures");
}

/**
 * Parse the fixture name out of a `fixture://<name>` ref. Throws on a non-fixture scheme OR an empty
 * name (`fixture://`) — a trajectory task MUST name a real fixture and MUST NOT point at a production
 * repo (NFR-006).
 */
export function fixtureName(ref: string): string {
  if (!ref.startsWith(FIXTURE_SCHEME)) {
    throw new Error(
      `sandbox fixture must use the ${FIXTURE_SCHEME} scheme (got ${JSON.stringify(ref)}) — ` +
        "a trajectory task MUST NOT point at a production repo (NFR-006).",
    );
  }
  const name = ref.slice(FIXTURE_SCHEME.length).trim();
  if (name.length === 0) {
    throw new Error(
      `sandbox fixture ref ${JSON.stringify(ref)} names no fixture (expected ${FIXTURE_SCHEME}<name>).`,
    );
  }
  return name;
}

/**
 * Open an ephemeral sandbox for a `fixture://<name>` ref: make a fresh temp dir and copy the
 * fixture tree into it. The returned `cwd` is the throwaway working tree.
 *
 * NFR-006: the sandbox is created under the OS temp dir and carries no credentials. The runner is
 * given ONLY this path; nothing it does can reach a production tree.
 *
 * Backward-compatible: called with just a ref it behaves exactly as before (lenient on a missing
 * fixture, default temp prefix). Pass {@link OpenSandboxOptions} to tag the temp prefix or require
 * the fixture to exist.
 *
 * TODO(M5): drive the copy through an isolated `GitProvider` (`isomorphic-git` on a memfs) so the
 * runner exercises the same clone/commit path as production but pointed at a scratch fs
 * (plan "Trajectory sandbox"). The contract for that seam is `GitProviderRef` from @ever-zero/plugin.
 */
export async function openSandbox(
  ref: string,
  options: OpenSandboxOptions = {},
): Promise<Sandbox> {
  // Validate the ref BEFORE any fs side effect so a bad ref never creates a temp dir.
  const name = fixtureName(ref);
  const src = join(fixturesRoot(), name);
  const fixtureExists = existsSync(src);

  if (options.requireFixture && !fixtureExists) {
    throw new Error(
      `fixture ${JSON.stringify(ref)} not found at ${src} (requireFixture). ` +
        "Author it under apps/e2e/fixtures/ or correct the task's sandboxFixture.",
    );
  }

  const base = await mkdtemp(join(tmpdir(), options.prefix ?? DEFAULT_SANDBOX_PREFIX));
  const cwd = join(base, name);
  await mkdir(cwd, { recursive: true });

  if (fixtureExists) {
    // Seed the throwaway tree from the framework-owned fixture repo.
    await cp(src, cwd, { recursive: true });
  }

  let disposed = false;
  return {
    fixture: ref,
    cwd,
    async snapshot(): Promise<FileTreeSnapshot> {
      return snapshotTree(cwd);
    },
    async diffSince(baseSnap: FileTreeSnapshot): Promise<string[]> {
      return diffTrees(baseSnap, await snapshotTree(cwd));
    },
    async dispose() {
      if (disposed) return;
      disposed = true;
      await rm(base, { recursive: true, force: true });
    },
  };
}

/**
 * Run `fn` against a fresh sandbox and ALWAYS dispose it afterwards (unless `keep`), so a fixture
 * never leaks across runs (FR-011). `keep` is the `--keep-sandbox` debugging escape hatch.
 *
 * Disposal runs even when `fn` throws AND even when `fn`'s own disposal would mask the original
 * error: the callback result/rejection is surfaced first, the dispose error (if any) is swallowed so
 * it can't hide the cause.
 */
export async function withSandbox<T>(
  ref: string,
  fn: (sandbox: Sandbox) => Promise<T>,
  keep = false,
  options: OpenSandboxOptions = {},
): Promise<T> {
  const sandbox = await openSandbox(ref, options);
  try {
    return await fn(sandbox);
  } finally {
    // Never let a dispose failure overwrite the callback's own error/result.
    if (!keep) await sandbox.dispose().catch(() => {});
  }
}
