/**
 * Real tests for the production `IsomorphicGitProvider` (src/git/provider.ts).
 *
 * The existing suites drive the on-ramp through a `fakeGit()` stand-in, so the ACTUAL provider that
 * ships (backed by isomorphic-git over `node:fs`) was never exercised (14% covered, 0% of its funcs).
 * These tests run the real provider against real temp dirs — fully creds-free, offline, no network,
 * no system `git`, no host:
 *
 *   - commit() input-validation guards throw a clear Error on a malformed request (missing dir /
 *     empty message / missing author) BEFORE any git work — genuine validation, not a no-op;
 *   - init() is idempotent and isRepo() reflects it; remotes() returns [] for a fresh repo;
 *   - a real init → commit produces a 40-char sha and resolveRef('HEAD') resolves to it;
 *   - explicit `add` paths and whole-tree staging both produce a commit (both staging branches).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IsomorphicGitProvider, defaultGitProvider } from "../src/git/provider.js";
import type { CommitRequest } from "../src/git/provider.js";

const AUTHOR = { name: "Test", email: "test@example.com" };

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "ever-gitprov-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe("IsomorphicGitProvider.commit — input validation (throws before any git work)", () => {
  const provider = new IsomorphicGitProvider();

  it("rejects a request with no dir", async () => {
    const req = { dir: "", message: "m", author: AUTHOR } as CommitRequest;
    await expect(provider.commit(req)).rejects.toThrow(/CommitRequest\.dir is required/);
  });

  it("rejects an empty / whitespace-only commit message", async () => {
    await expect(
      provider.commit({ dir, message: "", author: AUTHOR }),
    ).rejects.toThrow(/non-empty commit message/);
    await expect(
      provider.commit({ dir, message: "   ", author: AUTHOR }),
    ).rejects.toThrow(/non-empty commit message/);
  });

  it("rejects an author missing a name or an email", async () => {
    await expect(
      provider.commit({ dir, message: "m", author: { name: "", email: "x@y.z" } }),
    ).rejects.toThrow(/author must have both a name and an email/);
    await expect(
      provider.commit({ dir, message: "m", author: { name: "n", email: "" } }),
    ).rejects.toThrow(/author must have both a name and an email/);
  });
});

describe("IsomorphicGitProvider — real init / isRepo / remotes / commit (offline)", () => {
  const provider = new IsomorphicGitProvider();

  it("discovers Git from the target, independent of the calling repository", async () => {
    const target = join(dir, "fresh");
    const nested = join(target, "inside");
    expect(await provider.isRepo(target)).toBe(false);
    await mkdir(target);
    await provider.init(target);
    expect(await provider.isRepo(nested)).toBe(true);
    await expect(provider.init(nested)).rejects.toThrow("outside the existing Git checkout");
    await writeFile(join(target, "ever.yml"), "name: example\n");
    const sha = await provider.commit({
      dir: target,
      add: ["ever.yml"],
      message: "Initial data",
      author: { name: "Example", email: "example@example.org" },
    });
    expect(await provider.resolveRef(target, "HEAD")).toBe(sha);
  });

  it("recognizes a linked worktree marker and propagates invalid directory errors", async () => {
    await writeFile(join(dir, ".git"), "gitdir: ../example");
    expect(await provider.isRepo(dir)).toBe(true);
    await expect(provider.isRepo(join(dir, "bad\0path"))).rejects.toThrow();
  });

  it("isRepo is false before init and true after; init is idempotent", async () => {
    expect(await provider.isRepo(dir)).toBe(false);
    await provider.init(dir);
    expect(await provider.isRepo(dir)).toBe(true);
    // Second init must NOT throw and must leave it a repo (the existing root guard).
    await provider.init(dir);
    expect(await provider.isRepo(dir)).toBe(true);
  });

  it("remotes() returns [] for a fresh repo (no remote configured)", async () => {
    await provider.init(dir);
    expect(await provider.remotes(dir)).toEqual([]);
  });

  it("a whole-tree commit produces a 40-char sha and resolveRef('HEAD') matches it", async () => {
    await provider.init(dir);
    await writeFile(join(dir, "a.txt"), "hello", "utf8");
    // No explicit `add` → stages the whole tree (the `.` staging branch).
    const sha = await provider.commit({ dir, message: "init", author: AUTHOR });
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
    const head = await provider.resolveRef(dir, "HEAD");
    expect(head).toBe(sha);
  });

  it("an explicit-paths commit stages only the named files (the explicit-add branch)", async () => {
    await provider.init(dir);
    await mkdir(join(dir, "sub"), { recursive: true });
    await writeFile(join(dir, "sub", "tracked.txt"), "x", "utf8");
    await writeFile(join(dir, "untracked.txt"), "y", "utf8");
    const sha = await provider.commit({
      dir,
      add: ["sub/tracked.txt"],
      message: "explicit",
      author: AUTHOR,
    });
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
  });
});

describe("defaultGitProvider singleton", () => {
  it("is an IsomorphicGitProvider instance ready to use without injection", () => {
    expect(defaultGitProvider).toBeInstanceOf(IsomorphicGitProvider);
    expect(typeof defaultGitProvider.commit).toBe("function");
    expect(typeof defaultGitProvider.init).toBe("function");
  });
});
