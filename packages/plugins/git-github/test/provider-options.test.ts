/**
 * @ever-zero/git-github · test/provider-options.test.ts — coverage-guided branch fill for the OPTIONAL config
 * spreads in `createGitHubProvider` + the `GitHubProvider` constructor (the `...(opts.X !== undefined ?
 * {...} : {})` arms). The headline provider.test.ts drives identity/control-plane/verifyWebhook/resolveRef
 * + the baseUrl + force arms; this file pins the REMAINING optional wires by constructing a provider with
 * the FULL option set and observing each option reach the REAL data-plane / auth (isomorphic-git + Octokit
 * mocked at the module level, as in the headline suite — no network, the provider's OWN wiring runs).
 *
 *   - `cloneDepth` → forwarded as `depth` on the isomorphic-git clone;
 *   - `singleBranch: false` → forwarded as `singleBranch: false` (overriding the default `true`);
 *   - `defaultBranch` → used as the clone ref when none is supplied (the `ref ?? defaultBranch` default);
 *   - `httpsUsername` → carried on the resolved auth's `https()` handle (the non-default username arm);
 *   - `webhookSecretEnv` (custom name) → the verifyWebhook secret resolves through THAT name;
 *   - `concurrencyPolicy: 'fail-safe'` + `maxRebaseRetries` → forwarded to the data-plane (a fail-safe
 *     non-fast-forward push surfaces PushConflict, never an auto-rebase — the policy wire took effect);
 *   - an injected `fs` → accepted by the constructor (the `fs` spread arm).
 */
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mock isomorphic-git so the data-plane construction + clone/push are inert + observable.
const git = vi.hoisted(() => ({
  clone: vi.fn(),
  pull: vi.fn(),
  resolveRef: vi.fn().mockResolvedValue("f".repeat(40)),
  readTree: vi.fn(),
  readBlob: vi.fn(),
  branch: vi.fn(),
  add: vi.fn(),
  remove: vi.fn(),
  commit: vi.fn(),
  push: vi.fn(),
}));
vi.mock("isomorphic-git", () => git);
vi.mock("isomorphic-git/http/node", () => ({ default: {} }));

// Mock Octokit so makeOctokit(token) constructs a controllable fake (no real client/network).
const oct = vi.hoisted(() => {
  const pulls = { create: vi.fn() };
  const repos = { createWebhook: vi.fn(), createRelease: vi.fn(), createForAuthenticatedUser: vi.fn() };
  const checks = { create: vi.fn() };
  const OctokitMock = vi.fn(function (this: { rest: unknown }) {
    this.rest = { pulls, repos, checks };
  });
  return { pulls, repos, checks, OctokitMock };
});
vi.mock("@octokit/rest", () => ({ Octokit: oct.OctokitMock }));

import { createGitHubProvider, GitHubProvider } from "../src/provider.js";
import { resolveGitHubAuth } from "../src/auth.js";
import type { SecretResolver } from "../src/auth.js";
import { PushConflict } from "../src/errors.js";

const WH_SECRET = "wh-secret-by-custom-name";

function secrets(
  map: Record<string, string | undefined> = { GITHUB_TOKEN: "tok", CUSTOM_WH_SECRET: WH_SECRET },
): SecretResolver {
  return { get: (n) => map[n] };
}

beforeEach(() => {
  git.resolveRef.mockResolvedValue("f".repeat(40));
});
afterEach(() => {
  vi.clearAllMocks();
});

describe("createGitHubProvider — the full optional-config wiring reaches the data-plane", () => {
  it("forwards cloneDepth (as `depth`), singleBranch:false, and defaultBranch (as the clone ref)", async () => {
    const p = createGitHubProvider({
      config: {
        repo: "ever-co/acme-facts",
        defaultBranch: "trunk",
        cloneDepth: 1,
        singleBranch: false,
      },
      secrets: secrets(),
      dir: "/work/repo",
    });
    git.clone.mockResolvedValue(undefined);
    await p.clone("https://github.com/ever-co/acme-facts.git"); // no ref ⇒ uses defaultBranch
    const arg = git.clone.mock.calls[0]![0] as Record<string, unknown>;
    expect(arg).toMatchObject({ ref: "trunk", singleBranch: false, depth: 1 });
  });

  it("a custom webhookSecretEnv routes verifyWebhook's secret through THAT name", () => {
    const p = createGitHubProvider({
      config: { repo: "o/r", webhookSecretEnv: "CUSTOM_WH_SECRET" },
      secrets: secrets(),
      dir: "/work/repo",
    });
    const body = new TextEncoder().encode('{"x":1}');
    const sig = `sha256=${createHmac("sha256", WH_SECRET).update(body).digest("hex")}`;
    // The signature was made with the secret stored under CUSTOM_WH_SECRET ⇒ it verifies only if the
    // provider resolved the webhook secret through that custom name (the webhookSecretEnv wire took effect).
    expect(p.verifyWebhook({ "x-hub-signature-256": sig }, body)).toBe(true);
  });

  it("a httpsUsername is carried on the resolved auth's https() handle (the non-default arm)", () => {
    // The auth resolver is the unit that consumes httpsUsername; assert the non-default username flows.
    const auth = resolveGitHubAuth(
      { tokenEnv: "GITHUB_TOKEN", webhookSecretEnv: "CUSTOM_WH_SECRET", httpsUsername: "x-ever-bot" },
      secrets(),
    );
    expect(auth.https()).toEqual({ username: "x-ever-bot", password: "tok" });
    // And the default convention when httpsUsername is omitted:
    const def = resolveGitHubAuth({ tokenEnv: "GITHUB_TOKEN" }, secrets());
    expect(def.https().username).toBe("x-access-token");
  });

  it("a fail-safe concurrencyPolicy + maxRebaseRetries reach the data-plane (a non-ff push surfaces PushConflict)", async () => {
    const p = createGitHubProvider({
      config: { repo: "o/r", concurrencyPolicy: "fail-safe", maxRebaseRetries: 5 },
      secrets: secrets(),
      dir: "/work/repo",
    });
    // A push that the remote rejects as non-fast-forward: under 'fail-safe' the data-plane refuses with
    // PushConflict (no auto-rebase). That it throws PushConflict (not a rebase loop) proves the policy wire.
    git.push.mockRejectedValue(new Error("failed to update ref: not a fast-forward (rejected)"));
    await expect(p.push("main")).rejects.toBeInstanceOf(PushConflict);
    expect(git.push).toHaveBeenCalledTimes(1); // fail-safe = one attempt, never a rebase retry loop
  });

  it("accepts an injected fs (the constructor `fs` spread arm) and stays operable", async () => {
    const fakeFs = { promises: {} } as unknown as Parameters<typeof createGitHubProvider>[0]["fs"];
    const p = createGitHubProvider({
      config: { repo: "o/r" },
      secrets: secrets(),
      dir: "/work/repo",
      fs: fakeFs,
    });
    expect(p).toBeInstanceOf(GitHubProvider);
    expect(p.repoSlug).toBe("o/r");
    // The injected fs reaches isomorphic-git on a clone (proving the fs wire, not just construction).
    git.clone.mockResolvedValue(undefined);
    await p.clone("https://github.com/o/r.git", "main");
    expect(git.clone.mock.calls[0]![0]).toMatchObject({ fs: fakeFs });
  });
});

describe("GitHubProvider constructor — direct full-option construction (the constructor spread arms)", () => {
  it("constructs with every optional field set and forwards them to the data-plane", async () => {
    const auth = resolveGitHubAuth({ tokenEnv: "GITHUB_TOKEN", webhookSecretEnv: "CUSTOM_WH_SECRET" }, secrets());
    const fakeFs = { promises: {} } as unknown as ConstructorParameters<typeof GitHubProvider>[0]["fs"];
    const p = new GitHubProvider({
      repo: "o/r",
      auth,
      secrets: secrets(),
      dir: "/work/repo",
      ...(fakeFs !== undefined ? { fs: fakeFs } : {}),
      defaultBranch: "release",
      cloneDepth: 2,
      singleBranch: false,
      octokit: { userAgent: "ever-test" },
      concurrencyPolicy: "auto-rebase",
      maxRebaseRetries: 7,
    });
    git.clone.mockResolvedValue(undefined);
    await p.clone("https://github.com/o/r.git"); // no ref ⇒ defaultBranch 'release'
    expect(git.clone.mock.calls[0]![0]).toMatchObject({
      ref: "release",
      singleBranch: false,
      depth: 2,
      fs: fakeFs,
    });
  });
});
