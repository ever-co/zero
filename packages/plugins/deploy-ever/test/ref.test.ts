/**
 * Which ref an Ever One deploy builds (Ever One parity R151; Ever One spec 012 §4): the explicit
 * `--ref` → the CI PR ref → the CI branch → the checked-out branch → none, for PREVIEW deploys only;
 * the `pr:/branch:/tag:/commit:` shorthands become the git refs Ever One builds; refs git would refuse
 * are rejected before any request.
 */

import { describe, expect, it } from "vitest";

import { InvalidRefError, assertValidRef, resolveDeployRef, toGitRef } from "../src/index.js";

const noBranch = async (): Promise<string | undefined> => undefined;

describe("resolveDeployRef — order (spec 012 §4)", () => {
  it("the explicit --ref wins, on any environment", async () => {
    expect(await resolveDeployRef({ flag: "feature/x", environment: "preview", env: { GITHUB_REF_NAME: "main" } })).toEqual({
      ref: "feature/x",
      source: "flag",
    });
    expect(await resolveDeployRef({ flag: "refs/tags/v1.2", environment: "production", env: {} })).toEqual({
      ref: "refs/tags/v1.2",
      source: "flag",
    });
  });

  it("production without --ref sends no ref (CI/git fallbacks are for previews only)", async () => {
    expect(
      await resolveDeployRef({ environment: "production", env: { GITHUB_REF_NAME: "main" }, currentBranch: async () => "main" }),
    ).toEqual({ source: "none" });
  });

  it("a GitHub pull_request build uses its PR ref — never the branch (a fork's main must not share branch:main)", async () => {
    const env = {
      GITHUB_EVENT_NAME: "pull_request_target",
      GITHUB_REF: "refs/pull/42/merge",
      GITHUB_HEAD_REF: "main",
      GITHUB_REF_NAME: "42/merge",
    };
    expect(await resolveDeployRef({ environment: "preview", env, currentBranch: noBranch })).toEqual({
      ref: "refs/pull/42/merge",
      source: "ci-pr",
    });
  });

  it("pull_request_target (GITHUB_REF is the BASE branch) reads the PR number from the event payload — never the fork's branch", async () => {
    const env = {
      GITHUB_EVENT_NAME: "pull_request_target",
      GITHUB_REF: "refs/heads/main",
      GITHUB_HEAD_REF: "main",
      GITHUB_EVENT_PATH: "/tmp/event.json",
    };
    expect(
      await resolveDeployRef({ environment: "preview", env, readEventPayload: async () => ({ pull_request: { number: 57 } }) }),
    ).toEqual({ ref: "refs/pull/57/head", source: "ci-pr" });
    // no payload → no ref (the env alias), never the fork's branch name
    expect(await resolveDeployRef({ environment: "preview", env, readEventPayload: async () => undefined })).toEqual({ source: "none" });
  });

  it("a tag build deploys the tag, not a branch of that name", async () => {
    expect(
      await resolveDeployRef({ environment: "preview", env: { GITHUB_EVENT_NAME: "push", GITHUB_REF: "refs/tags/v1.2", GITHUB_REF_NAME: "v1.2" } }),
    ).toEqual({ ref: "refs/tags/v1.2", source: "ci-branch" });
    expect(await resolveDeployRef({ environment: "preview", env: { CI_COMMIT_TAG: "v2", CI_COMMIT_REF_NAME: "v2" } })).toEqual({
      ref: "refs/tags/v2",
      source: "ci-branch",
    });
  });

  it("a GitLab merge-request pipeline uses refs/merge-requests/<iid>/head", async () => {
    expect(
      await resolveDeployRef({ environment: "preview", env: { CI_MERGE_REQUEST_IID: "7", CI_COMMIT_REF_NAME: "feat" } }),
    ).toEqual({ ref: "refs/merge-requests/7/head", source: "ci-pr" });
  });

  it("then the CI branch, then the checked-out branch, then none", async () => {
    expect(await resolveDeployRef({ environment: "preview", env: { GITHUB_EVENT_NAME: "push", GITHUB_REF: "refs/heads/feature/a", GITHUB_REF_NAME: "feature/a" } })).toEqual({
      ref: "feature/a",
      source: "ci-branch",
    });
    expect(await resolveDeployRef({ environment: "preview", env: { CI_COMMIT_REF_NAME: "feat-b" } })).toEqual({
      ref: "feat-b",
      source: "ci-branch",
    });
    expect(await resolveDeployRef({ environment: "preview", env: {}, currentBranch: async () => "local/c" })).toEqual({
      ref: "local/c",
      source: "git",
    });
    expect(await resolveDeployRef({ environment: "preview", env: {}, currentBranch: noBranch })).toEqual({ source: "none" });
  });
});

describe("toGitRef — the key shorthands become git refs", () => {
  it("pr:<n> follows the project's Git host", () => {
    expect(toGitRef("pr:42")).toBe("refs/pull/42/head");
    expect(toGitRef("pr:42", "gitlab")).toBe("refs/merge-requests/42/head");
  });

  it("branch:, tag:, commit: and plain refs", () => {
    expect(toGitRef("branch:feature/x")).toBe("feature/x");
    expect(toGitRef("tag:v1.2")).toBe("refs/tags/v1.2");
    const sha = "a".repeat(40);
    expect(toGitRef(`commit:${sha}`)).toBe(sha);
    expect(toGitRef("refs/heads/feature/x")).toBe("refs/heads/feature/x");
  });

  it("refuses refs git (and Ever One) would refuse", () => {
    for (const bad of ["-x", "a..b", "a b", "a~1", "a^", "a:b", "x.lock", "a.lock/b", "/a", "a/", ".hidden", "a/.b", "pr:0", "pr:abc", "commit:xyz", "@", "a@{1}", "refs/remotes/origin/x", "refs/notes/x"]) {
      expect(() => toGitRef(bad), bad).toThrow(InvalidRefError);
    }
    expect(() => assertValidRef("")).toThrow(InvalidRefError);
  });
});
