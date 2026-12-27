/**
 * Branch coverage for the watch family (031 remote-watch-deploy).
 *
 *   - decision.ts assertValidPush: a PushEvent whose `files` is not an object throws (the §15.4 input
 *     guard) — reached through the public `decideWatch`.
 *   - watcher.ts act(): the MIXED-COMMIT rider that ALSO invalidates KV keys (alsoRevalidate +
 *     invalidateKeys + a cacheDriver), and the exhaustiveness `assertNeverAction` for an
 *     out-of-contract action (act is a PUBLIC method, so the defensive throw is observable).
 *   - reconciler.ts act(): the mixed-commit `alsoRevalidate` rider reached through `reconcileOnce()`.
 *
 * Every external is an in-process mock — no Git host SDK, no deploy vendor, no network.
 */

import { describe, it, expect, vi } from "vitest";
import {
  decideWatch,
  RuntimeWatcher,
  Reconciler,
  InMemoryLastRenderedSha,
} from "../src/index.js";
import type {
  PushEvent,
  RouteDependencyGraph,
  WatchSecrets,
  WatchEdge,
  WebhookVerifier,
  ReRenderAction,
  HeadPoller,
  DiffResolver,
} from "../src/index.js";

const SECRETS: WatchSecrets = { bypassTokenRef: "BYPASS_TOKEN", deployHookUrlRef: "DEPLOY_HOOK_URL" };

const knownGraph: RouteDependencyGraph = {
  isKnownFor: () => true,
  routesForDataKey: (k) => (k === "content/about.md" ? ["/about"] : k === "content/index.md" ? ["/"] : []),
};

function push(over: Partial<PushEvent>): PushEvent {
  return {
    headSha: "sha-1",
    ref: "refs/heads/main",
    repo: { owner: "acme", name: "data" },
    files: { added: [], modified: [], removed: [] },
    ...over,
  };
}

function fakeEdge() {
  return {
    target: "vercel" as const,
    transport: "github-push-webhook" as const,
    decide: (p: PushEvent) => decideWatch(p, knownGraph, SECRETS),
    revalidate: vi.fn(async () => {}),
    triggerRebake: vi.fn(async () => {}),
    invalidateKeys: vi.fn(async () => {}),
  } satisfies WatchEdge & {
    revalidate: ReturnType<typeof vi.fn>;
    triggerRebake: ReturnType<typeof vi.fn>;
    invalidateKeys: ReturnType<typeof vi.fn>;
  };
}

// ── decision.ts assertValidPush ────────────────────────────────────────────────

describe("decideWatch — the PushEvent input guard (assertValidPush)", () => {
  it("throws a TypeError when `files` is not an object", () => {
    const bad = { headSha: "h1", ref: "refs/heads/main", repo: { owner: "a", name: "b" }, files: null } as unknown as PushEvent;
    expect(() => decideWatch(bad, knownGraph, SECRETS)).toThrow(/files must be an object/);
  });
});

// ── watcher.ts act() — the mixed rider + invalidateKeys + exhaustiveness ────────

describe("RuntimeWatcher.act — mixed rider invalidates KV keys; unknown action fails closed", () => {
  it("a rebake carrying alsoRevalidate ALSO invalidates the rider's KV keys on a cache-driver edge", async () => {
    const edge = fakeEdge();
    const verifier: WebhookVerifier = { verifyWebhook: async () => true };
    const w = new RuntimeWatcher({ verifier, edge, deps: knownGraph, secrets: SECRETS, cacheDriver: "cf-kv" });
    const action: ReRenderAction = {
      kind: "rebake",
      deployHookRef: "DEPLOY_HOOK_URL",
      forSha: "mix9",
      alsoRevalidate: { kind: "revalidate", tags: ["data:content/about.md"], paths: ["/about"], dataVersion: "mix9" },
    } as unknown as ReRenderAction;

    await w.act(action);

    expect(edge.triggerRebake).toHaveBeenCalledOnce();
    expect(edge.revalidate).toHaveBeenCalledOnce(); // the rider revalidate fired
    // …and because a cacheDriver is wired, the rider's keys were invalidated in place.
    expect(edge.invalidateKeys).toHaveBeenCalledOnce();
    const [keys, driver] = edge.invalidateKeys.mock.calls[0]!;
    expect(driver).toBe("cf-kv");
    expect(keys).toEqual(["data:content/about.md", "/about"]); // dedupe(tags ++ paths)
  });

  it("throws a clear TypeError for an out-of-contract action kind (assertNeverAction)", async () => {
    const edge = fakeEdge();
    const verifier: WebhookVerifier = { verifyWebhook: async () => true };
    const w = new RuntimeWatcher({ verifier, edge, deps: knownGraph, secrets: SECRETS });
    await expect(w.act({ kind: "teleport" } as unknown as ReRenderAction)).rejects.toThrow(/unhandled action kind/);
  });
});

// ── reconciler.ts act() — the mixed rider through reconcileOnce ─────────────────

describe("Reconciler.reconcileOnce — a mixed-commit drift re-bakes AND revalidates the rider", () => {
  it("applies the alsoRevalidate rider on a reconciled mixed re-bake", async () => {
    const edge = fakeEdge();
    const last = new InMemoryLastRenderedSha("old");
    const poller: HeadPoller = { dataVersion: async () => "new-head" };
    // a mixed push: content + structural → a rebake with an alsoRevalidate rider (opt-in).
    const diffResolver: DiffResolver = {
      diff: async () =>
        push({ headSha: "new-head", files: { added: [], modified: ["content/about.md", "ever.yml"], removed: [] } }),
    };
    const reconciler = new Reconciler({
      poller,
      diffResolver,
      lastRendered: last,
      edge,
      deps: knownGraph,
      secrets: SECRETS,
      ref: "refs/heads/main",
      classifyOptions: { mixedAlsoRevalidate: true },
    });

    const result = await reconciler.reconcileOnce();

    expect(result.drifted).toBe(true);
    expect(edge.triggerRebake).toHaveBeenCalledOnce();
    expect(edge.revalidate).toHaveBeenCalledOnce(); // the rider revalidate fired through the reconciler
    expect(await last.current()).toBe("new-head"); // baseline advanced on the accepted re-bake
  });

  it("is a clean no-op when HEAD already equals the last-rendered baseline (steady state)", async () => {
    const edge = fakeEdge();
    const last = new InMemoryLastRenderedSha("same");
    const reconciler = new Reconciler({
      poller: { dataVersion: async () => "same" },
      diffResolver: { diff: async () => push({}) },
      lastRendered: last,
      edge,
      deps: knownGraph,
      secrets: SECRETS,
      ref: "refs/heads/main",
    });
    const result = await reconciler.reconcileOnce();
    expect(result.drifted).toBe(false);
    expect(edge.triggerRebake).not.toHaveBeenCalled();
  });
});
