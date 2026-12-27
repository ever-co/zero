/**
 * E-F13 · REMOTE-WATCH WHOLE-FLOW ROUNDTRIP — verify → decide → transport → observe, joined
 * (031-remote-watch-deploy cross-cutting #1; A#2/A#3/A#8).
 *
 * `RuntimeWatcher` / `Reconciler` / every `WatchEdge` are exercised today ONLY by their own unit tests
 * with faked verifier/edge/graph. No flow takes a (signed) push all the way through verify → decide →
 * the real transport → an observable re-render/re-bake. This flow joins the REAL pieces:
 *   - the REAL `@ever-zero/runtime` `RuntimeWatcher` + `Reconciler` (the actual verify-first + shared
 *     decision + dispatch orchestration — NOT re-implemented here);
 *   - the REAL `@ever-zero/deploy-node` `WatchEdge` (`createNodeWatchEdge`) over a fake KV/disk store — the
 *     genuine transport whose `revalidate` purges the precise keys IN PLACE and whose `triggerRebake`
 *     POSTs the Deploy Hook;
 *   - a high-fidelity LOCAL-FAKE `WebhookVerifier` that HMAC-verifies against a known secret (GitHub-App
 *     webhook signing is a missing credential → a local HMAC fake per the program's creds-free rule);
 *   - a route→data-key dependency graph (a real implementation of the `RouteDependencyGraph` interface;
 *     the framework's concrete render-time recorder lives in the shared @ever-zero/runtime tree, so this
 *     flow supplies an equivalent graph to prove the JOIN — the decision + transport are the real ones).
 *
 * Asserts the four whole-flow properties (A#2/A#3/A#8 + cross-cutting #1):
 *   (a) a CONTENT push (signed) → handle() → the precise `data:<key>` + `route:<path>` keys are
 *       invalidated IN PLACE, and the last-rendered SHA is UNCHANGED (a revalidate is not a re-bake);
 *   (b) a STRUCTURAL push (signed) → a Deploy-Hook POST fires (captured via a fake fetch) and the SHA
 *       ADVANCES to the pushed head;
 *   (c) a DROPPED webhook → `Reconciler.reconcileOnce()` polls HEAD vs last-rendered and converges via
 *       the SAME shared decision + transport (drift cannot silently persist);
 *   (d) the SAME signed push handled TWICE → no double effect (idempotency, NFR-007).
 *
 * CREDS-FREE: HMAC over a local secret, an in-memory fake cache store, and a fake `fetch` — no network
 * egress, no real Git host, no model. The genuinely-privileged real-GitHub-App verify leg is a missing
 * credential and is intentionally a local HMAC fake (program rules).
 */

import { createHmac } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The REAL runtime watcher + reconciler + shared decision (consumed, not re-implemented).
import {
  RuntimeWatcher,
  Reconciler,
  InMemoryLastRenderedSha,
  type WebhookVerifier,
  type WebhookDelivery,
  type RouteDependencyGraph,
  type PushEvent,
  type WatchSecrets,
  type HeadPoller,
  type DiffResolver,
  type RevalidateAction,
} from "@ever-zero/runtime";

// The REAL deploy-node transport edge (vendor-light SOURCE import, like E-F9) + its receiver.
import {
  createNodeWatchEdge,
  NODE_WATCH_SECRETS,
  type KeyValueCacheStore,
} from "../../../packages/plugins/deploy-node/src/watch-edge.js";

// ---------------------------------------------------------------------------
// Fixtures: a local-fake HMAC verifier, a real-interface dependency graph, a fake cache store.
// ---------------------------------------------------------------------------

const WEBHOOK_SECRET = "e-f13-shared-webhook-secret";

/** Sign a raw body the way a GitHub-style `x-hub-signature-256` header would (sha256 HMAC). */
function sign(body: Uint8Array, secret = WEBHOOK_SECRET): string {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

/**
 * A high-fidelity local-fake `WebhookVerifier`: it HMAC-verifies the `x-hub-signature-256` header over
 * the RAW body (the same shape a real GitHub-App webhook is verified with), constant-time-compared.
 * This is the FR-015 verify-first gate the runtime watcher enforces before any classify-and-act.
 */
function hmacVerifier(secret = WEBHOOK_SECRET): WebhookVerifier {
  return {
    verifyWebhook(headers: Record<string, string>, body: Uint8Array): boolean {
      const provided = headers["x-hub-signature-256"] ?? headers["X-Hub-Signature-256"];
      if (typeof provided !== "string") return false;
      const expected = sign(body, secret);
      if (provided.length !== expected.length) return false;
      let diff = 0;
      for (let i = 0; i < expected.length; i++) diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
      return diff === 0;
    },
  };
}

/**
 * A route→data-key dependency graph (a real implementation of the `RouteDependencyGraph` interface).
 * `content/about.md` grounds `/about`; the graph is "known" for any recorded dataVersion. This is the
 * precise-invalidation basis the shared decision keys off (§10, FR-007).
 */
function depGraph(known: Set<string>): RouteDependencyGraph {
  const map = new Map<string, string[]>([["content/about.md", ["/about"]]]);
  return {
    routesForDataKey: (key) => map.get(key) ?? [],
    isKnownFor: (dataVersion) => known.has(dataVersion),
  };
}

/** An in-memory KV/disk cache store the node edge purges keys from (the `removeItem` seam). */
function fakeCache(): KeyValueCacheStore & { removed: string[] } {
  const removed: string[] = [];
  return {
    removed,
    async removeItem(key: string): Promise<void> {
      removed.push(key);
    },
  };
}

/** A signed content push: edits `content/about.md` (grounds `/about`) → a precise revalidate. */
function contentDelivery(headSha: string): WebhookDelivery {
  const push: PushEvent = {
    headSha,
    ref: "refs/heads/main",
    repo: { owner: "acme", name: "site-data" },
    files: { added: [], modified: ["content/about.md"], removed: [] },
  };
  const body = new TextEncoder().encode(JSON.stringify(push));
  return { headers: { "x-hub-signature-256": sign(body) }, body, push };
}

/** A signed structural push: edits `.ever/instructions/tone.md` → a re-bake (safety default, D2). */
function structuralDelivery(headSha: string): WebhookDelivery {
  const push: PushEvent = {
    headSha,
    ref: "refs/heads/main",
    repo: { owner: "acme", name: "site-data" },
    files: { added: [], modified: [".ever/instructions/tone.md"], removed: [] },
  };
  const body = new TextEncoder().encode(JSON.stringify(push));
  return { headers: { "x-hub-signature-256": sign(body) }, body, push };
}

const SECRETS: WatchSecrets = NODE_WATCH_SECRETS;

describe("E-F13 · remote-watch whole-flow roundtrip (cross-cutting #1; A#2/A#3/A#8)", () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    // A fake fetch captures the Deploy-Hook POST (structural path) — no real network egress.
    fetchSpy = vi.fn(async () => ({ ok: true, status: 200 }) as Response);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Build the REAL watcher over the REAL node edge + the local-fake verifier + the dep graph. */
  function buildWatcher(known: Set<string>, lastRendered: InMemoryLastRenderedSha) {
    const cache = fakeCache();
    const deps = depGraph(known);
    const edge = createNodeWatchEdge({
      secrets: { resolve: async (name) => `https://hook.example/${name}` },
      cache,
      cacheDriver: "fs",
      deps,
      fetch: fetchSpy as unknown as typeof fetch,
    });
    // NOTE: we deliberately do NOT pass `cacheDriver` to the watcher — the node EDGE's own
    // `revalidate` invalidates the keys in place; passing it to the watcher too would double-invalidate
    // with a different key shape. The edge is the single transport that purges (§15.3 d).
    const watcher = new RuntimeWatcher({ verifier: hmacVerifier(), edge, deps, secrets: SECRETS, lastRendered });
    return { watcher, edge, cache, deps };
  }

  it("(a) a signed CONTENT push → precise keys invalidated in place; last-rendered SHA unchanged", async () => {
    const known = new Set<string>(["sha-content-1"]);
    const lastRendered = new InMemoryLastRenderedSha("sha-baseline");
    const { watcher, cache } = buildWatcher(known, lastRendered);

    const outcome = await watcher.handle(contentDelivery("sha-content-1"));

    expect(outcome.status).toBe("acted");
    if (outcome.status === "acted") expect(outcome.action.kind).toBe("revalidate");
    // The PRECISE keys the shared decision produced were purged IN PLACE (no build) — the data tag +
    // the route path (graph mapped content/about.md → /about). NFR-002: next request re-renders.
    expect(cache.removed).toEqual(["data:content/about.md", "route:/about"]);
    // A content revalidate changes freshness, NOT the baked head — the SHA baseline is unchanged.
    expect(await lastRendered.current()).toBe("sha-baseline");
    // No Deploy Hook fired on the content path (no build/redeploy).
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("(b) a signed STRUCTURAL push → Deploy-Hook POST fires and the SHA advances", async () => {
    const known = new Set<string>();
    const lastRendered = new InMemoryLastRenderedSha("sha-baseline");
    const { watcher, cache } = buildWatcher(known, lastRendered);

    const outcome = await watcher.handle(structuralDelivery("sha-structural-2"));

    expect(outcome.status).toBe("acted");
    if (outcome.status === "acted") expect(outcome.action.kind).toBe("rebake");
    // The Deploy Hook was POSTed (the structural re-bake path) — captured via the fake fetch.
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe("POST");
    // A re-bake advances the last-rendered baseline to the pushed head (FR-017).
    expect(await lastRendered.current()).toBe("sha-structural-2");
    // No content keys were purged on the pure-structural path.
    expect(cache.removed).toEqual([]);
  });

  it("(c) a DROPPED webhook converges via Reconciler.reconcileOnce() through the SAME decision+transport", async () => {
    // The webhook for the new structural HEAD never arrived; the reconciler polls + self-heals (FR-016).
    const lastRendered = new InMemoryLastRenderedSha("sha-baseline");
    const cache = fakeCache();
    const deps = depGraph(new Set<string>());
    const edge = createNodeWatchEdge({
      secrets: { resolve: async (name) => `https://hook.example/${name}` },
      cache,
      cacheDriver: "fs",
      deps,
      fetch: fetchSpy as unknown as typeof fetch,
    });

    // The data repo HEAD advanced to a new SHA the deployed state has not rendered.
    const poller: HeadPoller = { dataVersion: async () => "sha-dropped-3" };
    // The reconciler reconstructs the equivalent push by diffing baseline → HEAD (a structural change).
    const diffResolver: DiffResolver = {
      diff: async ({ to }) => ({
        headSha: to,
        ref: "refs/heads/main",
        repo: { owner: "acme", name: "site-data" },
        files: { added: [], modified: [".ever/instructions/tone.md"], removed: [] },
      }),
    };
    const reconciler = new Reconciler({
      poller,
      diffResolver,
      lastRendered,
      edge,
      deps,
      secrets: SECRETS,
      ref: "refs/heads/main",
    });

    const result = await reconciler.reconcileOnce();

    expect(result.drifted).toBe(true);
    if (result.drifted) {
      expect(result.action.kind).toBe("rebake");
      expect(result.to).toBe("sha-dropped-3");
    }
    // It converged through the SAME transport: the Deploy Hook fired and the baseline advanced (FR-017).
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(await lastRendered.current()).toBe("sha-dropped-3");

    // A SECOND pass with HEAD now == last-rendered is a no-op (the steady state; NFR-007).
    const second = await reconciler.reconcileOnce();
    expect(second.drifted).toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(1); // no extra Deploy-Hook POST
  });

  it("(d) the SAME signed push handled twice yields no double effect (idempotency, NFR-007)", async () => {
    const known = new Set<string>(["sha-content-idem"]);
    const lastRendered = new InMemoryLastRenderedSha("sha-baseline");
    const { watcher, cache } = buildWatcher(known, lastRendered);

    const delivery = contentDelivery("sha-content-idem");
    const first = await watcher.handle(delivery);
    const second = await watcher.handle(delivery);

    // Same head SHA ⇒ same action both times (idempotent input → output).
    expect(first.status).toBe("acted");
    expect(second.status).toBe("acted");
    if (first.status === "acted" && second.status === "acted") {
      expect(second.action).toEqual(first.action);
      const firstAction = first.action as RevalidateAction;
      expect(firstAction.dataVersion).toBe("sha-content-idem");
    }
    // Re-purging the same (already-removed) keys is a harmless no-op — the second handle removed the
    // SAME precise keys again (deleting an absent key is idempotent), never a wider/blanket purge.
    expect(cache.removed).toEqual([
      "data:content/about.md",
      "route:/about",
      "data:content/about.md",
      "route:/about",
    ]);
    // The SHA baseline never moved on the content path (no re-bake), twice.
    expect(await lastRendered.current()).toBe("sha-baseline");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects an UNVERIFIED push before any decide/transport (FR-015 verify-first gate)", async () => {
    const known = new Set<string>(["sha-bad"]);
    const lastRendered = new InMemoryLastRenderedSha("sha-baseline");
    const { watcher, cache } = buildWatcher(known, lastRendered);

    // A delivery whose signature does not match the body (a forged/tampered push).
    const good = contentDelivery("sha-bad");
    const tampered: WebhookDelivery = { ...good, headers: { "x-hub-signature-256": "sha256=deadbeef" } };
    const outcome = await watcher.handle(tampered);

    expect(outcome.status).toBe("rejected");
    if (outcome.status === "rejected") expect(outcome.reason).toBe("unverified");
    // Nothing was decided, purged, or POSTed — verify-first blocked it (FR-015).
    expect(cache.removed).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await lastRendered.current()).toBe("sha-baseline");
  });
});
