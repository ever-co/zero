/**
 * @ever-zero/deploy-vercel — contract tests over the Vercel WATCH-EDGE transport (feature 031, T015).
 *
 * Asserts (no network, no real Vercel project, no fs):
 *   - the adapter is a `WatchEdge` whose `decide()` returns the SHARED host-independent action — the
 *     same `{ kind, … }` shape every target produces (no forked decision — FR-008, NFR-001);
 *   - `revalidate(action)` hits **Ever Zero's own** Build-Output-API ISR route (`/__ever/revalidate`),
 *     NOT a Next.js app, carrying the BYPASS_TOKEN header resolved BY NAME (FR-012, FR-013, §15.4);
 *   - `triggerRebake(action)` POSTs the Deploy Hook resolved by `deployHookRef` and TOLERATES a host
 *     auto-cancelled duplicate in-flight build (FR-006, FR-010, NFR-007);
 *   - neither secret (BYPASS_TOKEN, hook URL) is echoed in an error (FR-014).
 */

import { describe, expect, it, vi } from "vitest";

import {
  createVercelWatchEdge,
  applyVercelAction,
  VERCEL_REVALIDATE_ROUTE,
  REVALIDATE_TOKEN_HEADER,
  VERCEL_WATCH_SECRETS,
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
  files: { added: ["content/new-section/index.md"], modified: ["ever.yml"], removed: [] },
};

function makeEdge(over: Partial<Parameters<typeof createVercelWatchEdge>[0]> = {}) {
  return createVercelWatchEdge({
    secrets: { resolve: vi.fn(async (name: string) => `value-of:${name}`) },
    deploymentBaseUrl: "https://acme.vercel.app",
    deps: knownDeps(),
    ...over,
  });
}

// --- decision (shared, host-independent) --------------------------------------

describe("Vercel watch edge — decide() is the shared host-independent policy (FR-008, NFR-001)", () => {
  it("classifies a content push to a precise revalidate keyed off dataVersion", () => {
    const action = makeEdge().decide(contentPush) as RevalidateAction;
    expect(action.kind).toBe("revalidate");
    expect(action.tags).toEqual(["data:content/about.md"]);
    expect(action.paths).toEqual(["/about"]);
    expect(action.dataVersion).toBe("9f2ac1"); // precise, not blanket (FR-007)
  });

  it("escalates a mixed (content + ever.yml) push to a rebake by name (FR-020, FR-014)", () => {
    const action = makeEdge().decide(structuralPush) as RebakeAction;
    expect(action.kind).toBe("rebake");
    expect(action.deployHookRef).toBe(VERCEL_WATCH_SECRETS.deployHookUrlRef);
    expect(action.deployHookRef).not.toMatch(/^https?:/); // a NAME, never an inlined URL (FR-014)
    expect(action.forSha).toBe("deadbeef");
  });

  it("identifies as the vercel target over the github-push-webhook transport (§15.3 b)", () => {
    const edge = makeEdge();
    expect(edge.target).toBe("vercel");
    expect(edge.transport).toBe("github-push-webhook");
  });
});

// --- content path → Ever Zero's OWN BO-API ISR route (NOT a Next.js app) -----------

describe("Vercel watch edge — revalidate hits Ever Zero's own BO-API ISR route (FR-012, §15.4)", () => {
  it("POSTs /__ever/revalidate with the BYPASS_TOKEN header resolved BY NAME", async () => {
    const resolve = vi.fn(async (name: string) => `tok:${name}`);
    const fetchSpy = vi.fn(async () => ({ ok: true, status: 200 }) as Response);
    const edge = makeEdge({ secrets: { resolve }, fetch: fetchSpy as unknown as typeof fetch });

    const action = edge.decide(contentPush) as RevalidateAction;
    await edge.revalidate(action);

    // Token resolved BY NAME (never a literal from ever.yml — FR-013/FR-014).
    expect(resolve).toHaveBeenCalledWith(VERCEL_WATCH_SECRETS.bypassTokenRef);

    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    // Ever Zero's OWN endpoint in ever.output/ — not a Next.js app route (FR-012).
    expect(url).toBe(`https://acme.vercel.app${VERCEL_REVALIDATE_ROUTE}`);
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers[REVALIDATE_TOKEN_HEADER]).toBe(`tok:${VERCEL_WATCH_SECRETS.bypassTokenRef}`);
    // The precise action is the body — a single-route purge, never a blanket one (FR-007).
    expect(JSON.parse(init.body as string)).toMatchObject({ kind: "revalidate", paths: ["/about"] });
  });

  it("refuses an empty (blanket) revalidate — precise, not blanket (FR-007)", async () => {
    const empty: RevalidateAction = { kind: "revalidate", tags: [], paths: [], dataVersion: "x" };
    await expect(makeEdge().revalidate(empty)).rejects.toThrow(/precise|blanket/i);
  });

  it("throws on a non-OK revalidation response WITHOUT echoing the token (FR-013)", async () => {
    const edge = makeEdge({
      secrets: { resolve: async () => "super-secret-token" },
      fetch: (async () => ({ ok: false, status: 401 }) as Response) as unknown as typeof fetch,
    });
    const err = await edge
      .revalidate(edge.decide(contentPush) as RevalidateAction)
      .catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain(VERCEL_REVALIDATE_ROUTE);
    expect((err as Error).message).not.toContain("super-secret-token");
  });
});

// --- structural path → Deploy Hook by name, auto-cancel tolerant --------------

describe("Vercel watch edge — rebake fires the Deploy Hook by name (FR-006, FR-010, NFR-007)", () => {
  it("resolves the hook URL BY NAME and POSTs it", async () => {
    const resolve = vi.fn(async (name: string) => `https://hook.vercel/${name}`);
    const fetchSpy = vi.fn(async () => ({ ok: true, status: 201 }) as Response);
    const edge = makeEdge({ secrets: { resolve }, fetch: fetchSpy as unknown as typeof fetch });

    const action = edge.decide(structuralPush) as RebakeAction;
    await edge.triggerRebake(action);

    expect(resolve).toHaveBeenCalledWith(VERCEL_WATCH_SECRETS.deployHookUrlRef);
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://hook.vercel/${VERCEL_WATCH_SECRETS.deployHookUrlRef}`);
    expect(init.method).toBe("POST");
  });

  it("tolerates a Vercel auto-cancelled duplicate in-flight build (409/429) — NOT an error", async () => {
    const edge = makeEdge({
      secrets: { resolve: async () => "https://hook.vercel/x" },
      fetch: (async () => ({ ok: false, status: 409 }) as Response) as unknown as typeof fetch,
    });
    await expect(
      edge.triggerRebake(edge.decide(structuralPush) as RebakeAction),
    ).resolves.toBeUndefined();
  });

  it("throws on a hard transport failure WITHOUT echoing the secret hook URL (FR-014)", async () => {
    const edge = makeEdge({
      secrets: { resolve: async () => "https://hook.vercel/secret-token" },
      fetch: (async () => ({ ok: false, status: 500 }) as Response) as unknown as typeof fetch,
    });
    const err = await edge
      .triggerRebake(edge.decide(structuralPush) as RebakeAction)
      .catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).not.toContain("secret-token");
  });
});

// --- applyVercelAction dispatch -----------------------------------------------

describe("applyVercelAction — uniform dispatch through the resolved edge", () => {
  it("routes a revalidate to the ISR route and a rebake to the Deploy Hook", async () => {
    const fetchSpy = vi.fn(async () => ({ ok: true, status: 200 }) as Response);
    const edge = makeEdge({
      secrets: { resolve: async (n) => `v:${n}` },
      fetch: fetchSpy as unknown as typeof fetch,
    });

    await applyVercelAction(edge, edge.decide(contentPush));
    expect((fetchSpy.mock.calls[0] as unknown as [string])[0]).toContain(VERCEL_REVALIDATE_ROUTE);

    await applyVercelAction(edge, edge.decide(structuralPush));
    // The second call is the Deploy Hook: the resolved hook URL (the ref name resolved by the fake).
    expect((fetchSpy.mock.calls[1] as unknown as [string])[0]).toBe(
      `v:${VERCEL_WATCH_SECRETS.deployHookUrlRef}`,
    );
  });
});

// --- additive classifyOptions tuning seam (still the ONE shared decision — no fork) -----

describe("Vercel watch edge — decide(options) tunes the SHARED policy without forking it (NFR-001)", () => {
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
    const viaEdge = makeEdge({ deps: pagesDeps() }).decide(pagesPush, customOptions);
    const viaRuntime = runtimeDecide(pagesPush, pagesDeps(), VERCEL_WATCH_SECRETS, customOptions);
    expect(viaEdge).toEqual(viaRuntime);
    expect(viaEdge.kind).toBe("revalidate");
  });

  it("an edge-level classifyOptions default applies to every decide() on that edge", () => {
    const edge = makeEdge({ deps: pagesDeps(), classifyOptions: customOptions });
    expect(edge.decide(pagesPush)).toEqual(
      runtimeDecide(pagesPush, pagesDeps(), VERCEL_WATCH_SECRETS, customOptions),
    );
  });

  it("omitting options leaves the decision byte-identical to the un-tuned shared call (default)", () => {
    expect(makeEdge().decide(contentPush)).toEqual(
      runtimeDecide(contentPush, knownDeps(), VERCEL_WATCH_SECRETS),
    );
  });

  it("re-exports the frozen DEFAULT_STRUCTURAL_PATHS (inspect/extend, never fork)", () => {
    expect(Object.isFrozen(DEFAULT_STRUCTURAL_PATHS)).toBe(true);
    expect(DEFAULT_STRUCTURAL_PATHS.some((r) => r.match === "ever.yml")).toBe(true);
  });
});

// --- additive transport hardening: empty Deploy-Hook secret fails attributably -----

describe("Vercel watch edge — triggerRebake guards an empty resolved hook secret (FR-014)", () => {
  it("throws a clear error (naming the REF, not the value) when the hook secret is empty", async () => {
    const fetchSpy = vi.fn();
    const edge = makeEdge({
      secrets: { resolve: async () => "" },
      fetch: fetchSpy as unknown as typeof fetch,
    });
    const err = await edge
      .triggerRebake(edge.decide(structuralPush) as RebakeAction)
      .catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain(VERCEL_WATCH_SECRETS.deployHookUrlRef);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
