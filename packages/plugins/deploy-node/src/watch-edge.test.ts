/**
 * @ever-zero/deploy-node — contract tests over the Node / VPS WATCH-EDGE transport (feature 031).
 *
 * Asserts (no network, no real process, no Redis/disk):
 *   - the adapter is a `WatchEdge` whose `decide()` returns the SHARED host-independent action — the
 *     same `{ kind, … }` shape every target produces (no forked decision — FR-008, NFR-001);
 *   - a `content` decision is applied via `invalidateKeys` against **Redis/disk** IN PLACE — no
 *     build, precise keys, never a blanket purge (FR-011, FR-007, §15.3 d);
 *   - a `structural` decision fires the Deploy Hook resolved BY NAME and TOLERATES a host
 *     auto-cancelled duplicate in-flight build (FR-006, FR-014, NFR-007);
 *   - secrets are referenced by NAME and never echoed (FR-014).
 */

import { describe, expect, it, vi } from "vitest";

import {
  createNodeWatchEdge,
  applyNodeAction,
  NODE_WATCH_SECRETS,
  type KeyValueCacheStore,
} from "./watch-edge.js";
import { decideWatch as runtimeDecide } from "@ever-zero/runtime";
import {
  DEFAULT_STRUCTURAL_PATHS,
  type ClassifyOptions,
  type PushEvent,
  type RebakeAction,
  type RevalidateAction,
  type RouteDependencyGraph,
  type StructuralPathRule,
} from "./watch-contract.js";
import type { CacheDriverChoice } from "./deploy-target.js";

// --- in-test fakes (no IO) ----------------------------------------------------

/** A KNOWN dependency graph: `content/about.md` grounds the `/about` route. */
function knownDeps(): RouteDependencyGraph {
  return {
    routesForDataKey: (key) => (key === "content/about.md" ? ["/about"] : []),
    isKnownFor: () => true,
  };
}

function fakeCache(): KeyValueCacheStore & { removed: string[] } {
  const removed: string[] = [];
  return {
    removed,
    async removeItem(key: string): Promise<void> {
      removed.push(key);
    },
  };
}

const contentPush: PushEvent = {
  headSha: "9f2ac1",
  ref: "refs/heads/main",
  repo: { owner: "acme", name: "site-data" },
  files: { added: [], modified: ["content/about.md"], removed: [] },
};

const structuralPush: PushEvent = {
  headSha: "deadbeef",
  ref: "refs/heads/main",
  repo: { owner: "acme", name: "site-data" },
  files: { added: [], modified: [".ever/instructions/tone.md"], removed: [] },
};

function makeEdge(over: Partial<Parameters<typeof createNodeWatchEdge>[0]> = {}) {
  return createNodeWatchEdge({
    secrets: { resolve: vi.fn() },
    cache: fakeCache(),
    cacheDriver: "fs",
    deps: knownDeps(),
    ...over,
  });
}

// --- decision (shared, host-independent) --------------------------------------

describe("Node watch edge — decide() is the shared host-independent policy (FR-008, NFR-001)", () => {
  it("classifies a content push to a precise revalidate keyed off dataVersion", () => {
    const action = makeEdge().decide(contentPush) as RevalidateAction;
    expect(action.kind).toBe("revalidate");
    expect(action.tags).toEqual(["data:content/about.md"]);
    expect(action.paths).toEqual(["/about"]);
    expect(action.dataVersion).toBe("9f2ac1"); // precise, not blanket (FR-007)
  });

  it("classifies a .ever/ instructions edit to a rebake (safety default, research D2)", () => {
    const action = makeEdge().decide(structuralPush) as RebakeAction;
    expect(action.kind).toBe("rebake");
    expect(action.deployHookRef).toBe(NODE_WATCH_SECRETS.deployHookUrlRef);
    expect(action.deployHookRef).not.toMatch(/^https?:/); // a NAME, never an inlined URL (FR-014)
    expect(action.forSha).toBe("deadbeef");
  });

  it("identifies as the node target over the process-receiver transport (§15.3 d)", () => {
    const edge = makeEdge();
    expect(edge.target).toBe("node");
    expect(edge.transport).toBe("process-receiver");
  });

  it("rejects an edge-KV cache driver at construction (Workers-only primitive — §15.3 c/d)", () => {
    expect(() => makeEdge({ cacheDriver: "cf-kv" as CacheDriverChoice })).toThrow(/node target/i);
  });
});

// --- content path → Redis/disk invalidation IN PLACE (no build) ---------------

describe("Node watch edge — revalidate invalidates Redis/disk in place (FR-011, §15.3 d)", () => {
  it("removes the precise data/route keys from the store and never fetches a build", async () => {
    const cache = fakeCache();
    const fetchSpy = vi.fn();
    const edge = makeEdge({ cache, fetch: fetchSpy as unknown as typeof fetch });

    await edge.revalidate(edge.decide(contentPush) as RevalidateAction);

    expect(cache.removed).toEqual(["data:content/about.md", "route:/about"]);
    expect(fetchSpy).not.toHaveBeenCalled(); // no build/redeploy on the content path (NFR-002)
  });

  it("works for the redis driver too (disk + Redis are both standalone primitives)", async () => {
    const cache = fakeCache();
    const edge = makeEdge({ cache, cacheDriver: "redis" });
    await edge.revalidate(edge.decide(contentPush) as RevalidateAction);
    expect(cache.removed).toEqual(["data:content/about.md", "route:/about"]);
  });

  it("honours an optional key prefix", async () => {
    const cache = fakeCache();
    const edge = makeEdge({ cache, keyPrefix: "ever" });
    await edge.revalidate(edge.decide(contentPush) as RevalidateAction);
    expect(cache.removed).toEqual(["ever:data:content/about.md", "ever:route:/about"]);
  });

  it("invalidateKeys rejects an edge-KV driver (not servable on a standalone runtime)", async () => {
    const edge = makeEdge();
    await expect(edge.invalidateKeys!(["data:x"], "cf-kv")).rejects.toThrow(/standalone driver/);
  });

  it("refuses an empty (blanket) revalidate — precise, not blanket (FR-007)", async () => {
    const empty: RevalidateAction = { kind: "revalidate", tags: [], paths: [], dataVersion: "x" };
    await expect(makeEdge().revalidate(empty)).rejects.toThrow(/precise/i);
  });

  it("removing the same key twice is idempotent (NFR-007)", async () => {
    const cache = fakeCache();
    const edge = makeEdge({ cache });
    await edge.invalidateKeys!(["data:content/about.md"], "fs");
    await edge.invalidateKeys!(["data:content/about.md"], "fs");
    expect(cache.removed).toEqual(["data:content/about.md", "data:content/about.md"]);
  });
});

// --- structural path → Deploy Hook by name, auto-cancel tolerant --------------

describe("Node watch edge — rebake fires the Deploy Hook by name (FR-006, FR-014, NFR-007)", () => {
  it("resolves the hook URL BY NAME and POSTs it", async () => {
    const resolve = vi.fn(async (name: string) => `https://hook.example/${name}`);
    const fetchSpy = vi.fn(async () => ({ ok: true, status: 200 }) as Response);
    const edge = makeEdge({ secrets: { resolve }, fetch: fetchSpy as unknown as typeof fetch });

    await edge.triggerRebake(edge.decide(structuralPush) as RebakeAction);

    expect(resolve).toHaveBeenCalledWith(NODE_WATCH_SECRETS.deployHookUrlRef);
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://hook.example/${NODE_WATCH_SECRETS.deployHookUrlRef}`);
    expect(init.method).toBe("POST");
  });

  it("tolerates a host auto-cancelled duplicate in-flight build (409/429) — NOT an error", async () => {
    const edge = makeEdge({
      secrets: { resolve: async () => "https://hook.example/x" },
      fetch: (async () => ({ ok: false, status: 429 }) as Response) as unknown as typeof fetch,
    });
    await expect(
      edge.triggerRebake(edge.decide(structuralPush) as RebakeAction),
    ).resolves.toBeUndefined();
  });

  it("throws on a hard transport failure WITHOUT echoing the secret hook URL (FR-014)", async () => {
    const edge = makeEdge({
      secrets: { resolve: async () => "https://hook.example/secret-token" },
      fetch: (async () => ({ ok: false, status: 500 }) as Response) as unknown as typeof fetch,
    });
    const err = await edge
      .triggerRebake(edge.decide(structuralPush) as RebakeAction)
      .catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).not.toContain("secret-token");
  });
});

// --- applyNodeAction dispatch -------------------------------------------------

describe("applyNodeAction — uniform dispatch through the resolved edge", () => {
  it("routes a revalidate to the store and a rebake to the Deploy Hook", async () => {
    const cache = fakeCache();
    const fetchSpy = vi.fn(async () => ({ ok: true, status: 200 }) as Response);
    const edge = makeEdge({
      cache,
      secrets: { resolve: async (n) => `https://hook/${n}` },
      fetch: fetchSpy as unknown as typeof fetch,
    });

    await applyNodeAction(edge, edge.decide(contentPush));
    expect(cache.removed.length).toBe(2);
    expect(fetchSpy).not.toHaveBeenCalled();

    await applyNodeAction(edge, edge.decide(structuralPush));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

// --- additive classifyOptions tuning seam (still the ONE shared decision — no fork) -----

describe("Node watch edge — decide(options) tunes the SHARED policy without forking it (NFR-001)", () => {
  /** A custom content root: docs live under `pages/` here, not the default `content/`. */
  const customOptions: ClassifyOptions = { contentRoot: "pages/" };
  /** A graph that grounds the `pages/about.md` data key on `/about` (so a tuned edit is content). */
  function pagesDeps(): RouteDependencyGraph {
    return {
      routesForDataKey: (key) => (key === "pages/about.md" ? ["/about"] : []),
      isKnownFor: () => true,
    };
  }
  const pagesPush: PushEvent = {
    headSha: "c0ffee",
    ref: "refs/heads/main",
    repo: { owner: "acme", name: "site-data" },
    files: { added: [], modified: ["pages/about.md"], removed: [] },
  };

  it("a per-call options argument is byte-identical to a direct @ever-zero/runtime call (same tuning)", () => {
    const edge = makeEdge({ deps: pagesDeps() });
    const viaEdge = edge.decide(pagesPush, customOptions);
    const viaRuntime = runtimeDecide(pagesPush, pagesDeps(), NODE_WATCH_SECRETS, customOptions);
    expect(viaEdge).toEqual(viaRuntime);
    // With the custom content root + a graph that knows the key, the `pages/` edit is precise content.
    expect(viaEdge.kind).toBe("revalidate");
  });

  it("an edge-level classifyOptions default applies to every decide() on that edge", () => {
    const edge = makeEdge({ deps: pagesDeps(), classifyOptions: customOptions });
    expect(edge.decide(pagesPush)).toEqual(
      runtimeDecide(pagesPush, pagesDeps(), NODE_WATCH_SECRETS, customOptions),
    );
  });

  it("a per-call options overrides the edge-level default for that one call", () => {
    // Edge default would treat `pages/` as non-content (→ structural); the per-call options wins.
    const edge = makeEdge({ deps: pagesDeps(), classifyOptions: { contentRoot: "never/" } });
    expect(edge.decide(pagesPush, customOptions).kind).toBe("revalidate");
    // And without the per-call override, the edge default applies (structural new-route → rebake).
    expect(edge.decide(pagesPush).kind).toBe("rebake");
  });

  it("omitting options leaves the decision byte-identical to the un-tuned shared call (default)", () => {
    const viaEdge = makeEdge().decide(contentPush);
    const viaRuntime = runtimeDecide(contentPush, knownDeps(), NODE_WATCH_SECRETS);
    expect(viaEdge).toEqual(viaRuntime);
  });

  it("re-exports the frozen DEFAULT_STRUCTURAL_PATHS so adapters can EXTEND (not fork) the policy", () => {
    expect(Object.isFrozen(DEFAULT_STRUCTURAL_PATHS)).toBe(true);
    // A custom rule appended to the default still routes through the ONE shared decision.
    const extended: readonly StructuralPathRule[] = [
      ...DEFAULT_STRUCTURAL_PATHS,
      { match: "schema/", reason: "new-route" },
    ];
    const schemaPush: PushEvent = {
      headSha: "5cheppa",
      ref: "refs/heads/main",
      repo: { owner: "acme", name: "site-data" },
      files: { added: [], modified: ["schema/user.graphql"], removed: [] },
    };
    const action = makeEdge().decide(schemaPush, { structuralPaths: extended });
    expect(action.kind).toBe("rebake"); // the appended rule made it structural
  });
});

// --- additive transport hardening: empty Deploy-Hook secret fails attributably -----

describe("Node watch edge — triggerRebake guards an empty resolved hook secret (FR-014)", () => {
  it("throws a clear error (naming the REF, not the value) when the hook secret is empty", async () => {
    const fetchSpy = vi.fn();
    const edge = makeEdge({
      secrets: { resolve: async () => "" }, // resolver returns an empty value
      fetch: fetchSpy as unknown as typeof fetch,
    });
    const err = await edge
      .triggerRebake(edge.decide(structuralPush) as RebakeAction)
      .catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain(NODE_WATCH_SECRETS.deployHookUrlRef);
    // It must not even attempt the POST with an empty URL.
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
