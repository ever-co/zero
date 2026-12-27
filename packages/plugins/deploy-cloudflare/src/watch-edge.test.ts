/**
 * @ever-zero/deploy-cloudflare — contract tests over the Cloudflare WATCH-EDGE transport (feature 031).
 *
 * Asserts (no network, no real Worker, no fs):
 *   - the adapter is a `WatchEdge` whose `decide()` returns the SHARED host-independent action — the
 *     same `{ kind, … }` shape every target produces (no forked decision — FR-008, NFR-001);
 *   - a `content` decision is applied via `invalidateKeys` against **Workers KV** IN PLACE — no
 *     vendor build, precise keys, never a blanket purge (FR-011, FR-007, §15.3 c);
 *   - a `structural` decision fires the Deploy Hook resolved BY NAME and TOLERATES a host
 *     auto-cancelled duplicate in-flight build (FR-006, FR-014, NFR-007);
 *   - secrets are referenced by NAME and never echoed (FR-014).
 */

import { describe, expect, it, vi } from "vitest";

import {
  createCloudflareWatchEdge,
  applyCloudflareAction,
  CLOUDFLARE_INVALIDATION_DRIVER,
  CLOUDFLARE_WATCH_SECRETS,
  type WorkersKvNamespace,
} from "./watch-edge.js";
import { decideWatch as runtimeDecide } from "@ever-zero/runtime";
import {
  DEFAULT_STRUCTURAL_PATHS,
  type ClassifyOptions,
  type PushEvent,
  type RebakeAction,
  type RevalidateAction,
  type RouteDependencyGraph,
} from "./watch-contract.js";

// --- in-test fakes (no IO) ----------------------------------------------------

/** A KNOWN dependency graph: `content/about.md` grounds the `/about` route. */
function knownDeps(): RouteDependencyGraph {
  return {
    routesForDataKey: (key) => (key === "content/about.md" ? ["/about"] : []),
    isKnownFor: () => true,
  };
}

function fakeKv(): WorkersKvNamespace & { deleted: string[] } {
  const deleted: string[] = [];
  return {
    deleted,
    async delete(key: string): Promise<void> {
      deleted.push(key);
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
  files: { added: [], modified: ["ever.yml"], removed: [] },
};

// --- decision (shared, host-independent) --------------------------------------

describe("Cloudflare watch edge — decide() is the shared host-independent policy (FR-008, NFR-001)", () => {
  it("classifies a content push to a precise revalidate keyed off dataVersion", () => {
    const edge = createCloudflareWatchEdge({
      secrets: { resolve: vi.fn() },
      kv: fakeKv(),
      deps: knownDeps(),
    });
    const action = edge.decide(contentPush) as RevalidateAction;
    expect(action.kind).toBe("revalidate");
    expect(action.tags).toEqual(["data:content/about.md"]);
    expect(action.paths).toEqual(["/about"]);
    expect(action.dataVersion).toBe("9f2ac1"); // precise, not blanket (FR-007)
  });

  it("classifies an ever.yml push to a rebake referencing the Deploy Hook BY NAME (FR-006, FR-014)", () => {
    const edge = createCloudflareWatchEdge({
      secrets: { resolve: vi.fn() },
      kv: fakeKv(),
      deps: knownDeps(),
    });
    const action = edge.decide(structuralPush) as RebakeAction;
    expect(action.kind).toBe("rebake");
    expect(action.deployHookRef).toBe(CLOUDFLARE_WATCH_SECRETS.deployHookUrlRef);
    // It is a NAME, never an inlined URL.
    expect(action.deployHookRef).not.toMatch(/^https?:/);
    expect(action.forSha).toBe("deadbeef");
  });

  it("identifies as the cloudflare target over the worker-receiver transport (§15.3 c)", () => {
    const edge = createCloudflareWatchEdge({
      secrets: { resolve: vi.fn() },
      kv: fakeKv(),
      deps: knownDeps(),
    });
    expect(edge.target).toBe("cloudflare");
    expect(edge.transport).toBe("worker-receiver");
  });
});

// --- content path → KV invalidation IN PLACE (no vendor build) ----------------

describe("Cloudflare watch edge — revalidate invalidates Workers KV in place (FR-011, §15.3 c)", () => {
  it("deletes the precise data/route keys from KV and never fetches a build", async () => {
    const kv = fakeKv();
    const fetchSpy = vi.fn();
    const edge = createCloudflareWatchEdge({
      secrets: { resolve: vi.fn() },
      kv,
      deps: knownDeps(),
      fetch: fetchSpy as unknown as typeof fetch,
    });

    const action = edge.decide(contentPush) as RevalidateAction;
    await edge.revalidate(action);

    expect(kv.deleted).toEqual(["data:content/about.md", "route:/about"]);
    // No build/redeploy on the content path (NFR-002) — the Deploy Hook fetch is never called.
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("honours an optional KV key prefix (mirrors kvMount base)", async () => {
    const kv = fakeKv();
    const edge = createCloudflareWatchEdge({
      secrets: { resolve: vi.fn() },
      kv,
      deps: knownDeps(),
      keyPrefix: "ever",
    });
    await edge.revalidate(edge.decide(contentPush) as RevalidateAction);
    expect(kv.deleted).toEqual(["ever:data:content/about.md", "ever:route:/about"]);
  });

  it("invalidateKeys rejects a non-Workers-KV driver (wrong target wiring)", async () => {
    const edge = createCloudflareWatchEdge({
      secrets: { resolve: vi.fn() },
      kv: fakeKv(),
      deps: knownDeps(),
    });
    await expect(edge.invalidateKeys!(["data:x"], "redis")).rejects.toThrow(/Workers KV/);
  });

  it("refuses an empty (blanket) revalidate — precise, not blanket (FR-007)", async () => {
    const edge = createCloudflareWatchEdge({
      secrets: { resolve: vi.fn() },
      kv: fakeKv(),
      deps: knownDeps(),
    });
    const empty: RevalidateAction = { kind: "revalidate", tags: [], paths: [], dataVersion: "x" };
    await expect(edge.revalidate(empty)).rejects.toThrow(/precise/i);
  });

  it("invalidating the same key twice is idempotent (NFR-007)", async () => {
    const kv = fakeKv();
    const edge = createCloudflareWatchEdge({
      secrets: { resolve: vi.fn() },
      kv,
      deps: knownDeps(),
    });
    await edge.invalidateKeys!(["data:content/about.md"], CLOUDFLARE_INVALIDATION_DRIVER);
    await edge.invalidateKeys!(["data:content/about.md"], CLOUDFLARE_INVALIDATION_DRIVER);
    expect(kv.deleted).toEqual(["data:content/about.md", "data:content/about.md"]);
  });
});

// --- structural path → Deploy Hook by name, auto-cancel tolerant --------------

describe("Cloudflare watch edge — rebake fires the Deploy Hook by name (FR-006, FR-014, NFR-007)", () => {
  it("resolves the hook URL BY NAME and POSTs it, never echoing the URL", async () => {
    const resolve = vi.fn(async (name: string) => `https://hook.example/${name}`);
    const fetchSpy = vi.fn(async () => ({ ok: true, status: 200 }) as Response);
    const edge = createCloudflareWatchEdge({
      secrets: { resolve },
      kv: fakeKv(),
      deps: knownDeps(),
      fetch: fetchSpy as unknown as typeof fetch,
    });

    const action = edge.decide(structuralPush) as RebakeAction;
    await edge.triggerRebake(action);

    expect(resolve).toHaveBeenCalledWith(CLOUDFLARE_WATCH_SECRETS.deployHookUrlRef);
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://hook.example/${CLOUDFLARE_WATCH_SECRETS.deployHookUrlRef}`);
    expect(init.method).toBe("POST");
  });

  it("tolerates a host auto-cancelled duplicate in-flight build (409/429) — NOT an error", async () => {
    const edge = createCloudflareWatchEdge({
      secrets: { resolve: async () => "https://hook.example/x" },
      kv: fakeKv(),
      deps: knownDeps(),
      fetch: (async () => ({ ok: false, status: 409 }) as Response) as unknown as typeof fetch,
    });
    await expect(
      edge.triggerRebake(edge.decide(structuralPush) as RebakeAction),
    ).resolves.toBeUndefined();
  });

  it("throws on a hard transport failure WITHOUT echoing the secret hook URL (FR-014)", async () => {
    const edge = createCloudflareWatchEdge({
      secrets: { resolve: async () => "https://hook.example/secret-token" },
      kv: fakeKv(),
      deps: knownDeps(),
      fetch: (async () => ({ ok: false, status: 500 }) as Response) as unknown as typeof fetch,
    });
    const err = await edge
      .triggerRebake(edge.decide(structuralPush) as RebakeAction)
      .catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).not.toContain("secret-token");
  });
});

// --- applyCloudflareAction dispatch -------------------------------------------

describe("applyCloudflareAction — uniform dispatch through the resolved edge", () => {
  it("routes a revalidate to KV and a rebake to the Deploy Hook", async () => {
    const kv = fakeKv();
    const fetchSpy = vi.fn(async () => ({ ok: true, status: 200 }) as Response);
    const edge = createCloudflareWatchEdge({
      secrets: { resolve: async (n) => `https://hook/${n}` },
      kv,
      deps: knownDeps(),
      fetch: fetchSpy as unknown as typeof fetch,
    });

    await applyCloudflareAction(edge, edge.decide(contentPush));
    expect(kv.deleted.length).toBe(2);
    expect(fetchSpy).not.toHaveBeenCalled();

    await applyCloudflareAction(edge, edge.decide(structuralPush));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

// --- additive classifyOptions tuning seam (still the ONE shared decision — no fork) -----

describe("Cloudflare watch edge — decide(options) tunes the SHARED policy without forking it (NFR-001)", () => {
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

  function edgeWith(over: Partial<Parameters<typeof createCloudflareWatchEdge>[0]> = {}) {
    return createCloudflareWatchEdge({
      secrets: { resolve: vi.fn() },
      kv: fakeKv(),
      deps: knownDeps(),
      ...over,
    });
  }

  it("a per-call options argument is byte-identical to a direct @ever-zero/runtime call (same tuning)", () => {
    const viaEdge = edgeWith({ deps: pagesDeps() }).decide(pagesPush, customOptions);
    const viaRuntime = runtimeDecide(pagesPush, pagesDeps(), CLOUDFLARE_WATCH_SECRETS, customOptions);
    expect(viaEdge).toEqual(viaRuntime);
    expect(viaEdge.kind).toBe("revalidate");
  });

  it("an edge-level classifyOptions default applies to every decide() on that edge", () => {
    const edge = edgeWith({ deps: pagesDeps(), classifyOptions: customOptions });
    expect(edge.decide(pagesPush)).toEqual(
      runtimeDecide(pagesPush, pagesDeps(), CLOUDFLARE_WATCH_SECRETS, customOptions),
    );
  });

  it("omitting options leaves the decision byte-identical to the un-tuned shared call (default)", () => {
    expect(edgeWith().decide(contentPush)).toEqual(
      runtimeDecide(contentPush, knownDeps(), CLOUDFLARE_WATCH_SECRETS),
    );
  });

  it("re-exports the frozen DEFAULT_STRUCTURAL_PATHS (inspect/extend, never fork)", () => {
    expect(Object.isFrozen(DEFAULT_STRUCTURAL_PATHS)).toBe(true);
    expect(DEFAULT_STRUCTURAL_PATHS.some((r) => r.match === ".ever/kit/")).toBe(true);
  });
});

// --- additive transport hardening: empty Deploy-Hook secret fails attributably -----

describe("Cloudflare watch edge — triggerRebake guards an empty resolved hook secret (FR-014)", () => {
  it("throws a clear error (naming the REF, not the value) when the hook secret is empty", async () => {
    const fetchSpy = vi.fn();
    const edge = createCloudflareWatchEdge({
      secrets: { resolve: async () => "" },
      kv: fakeKv(),
      deps: knownDeps(),
      fetch: fetchSpy as unknown as typeof fetch,
    });
    const err = await edge
      .triggerRebake(edge.decide(structuralPush) as RebakeAction)
      .catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain(CLOUDFLARE_WATCH_SECRETS.deployHookUrlRef);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
