/**
 * Branch-coverage closure — the IsomorphicGitProvider.remotes() error handler (provider.ts 139-141).
 *
 * `git.listRemotes` is extremely tolerant: on a missing/odd repo it returns `[]` rather than throwing,
 * so no realistic on-disk directory state forces the `catch`. The catch nonetheless guards a REAL
 * failure mode — an unexpected error from the git backend — and its documented behavior is to degrade
 * to `[]` (an empty remote list) instead of propagating. We assert that real behavior by mocking the
 * lazily-imported `isomorphic-git` so `listRemotes` throws; every other call site is untouched.
 */

import { describe, expect, it, vi } from "vitest";

// Force the lazily-imported isomorphic-git's listRemotes to throw; keep the rest minimal.
vi.mock("isomorphic-git", () => ({
  default: {
    listRemotes: async () => {
      throw new Error("simulated git backend failure");
    },
  },
}));

const { IsomorphicGitProvider } = await import("../src/git/provider.js");

describe("IsomorphicGitProvider.remotes — degrades to [] when listRemotes throws (provider.ts 139-141)", () => {
  it("returns an empty remote list (does not propagate) when the git backend throws", async () => {
    const provider = new IsomorphicGitProvider();
    const remotes = await provider.remotes("any-dir");
    expect(remotes).toEqual([]);
  });
});
