/**
 * Data-repo watch — R3 v2 surface, DEEPER coverage (spec 031-remote-watch-deploy, §15.4).
 *
 * Complements `watch-decision.test.ts` (the baseline) with the v2 scenarios that file does not
 * exercise:
 *   - classify/decideAction edge cases: REMOVED content files, `.ever/` safety-default escalation,
 *     coarse index/root fallback, the standalone `decideWatchAction` export, type guards.
 *   - the watcher's VERIFY-FIRST ORDERING guarantee (FR-015): verifyWebhook is called BEFORE
 *     classify/act — proven via call-order, not just "rejected on false". REJECTS on a bad HMAC
 *     before any classification touches the diff.
 *   - the full watcher act path for a MIXED commit (content + structural ⇒ rebake, FR-020) and the
 *     content-revalidate "does NOT advance LastRenderedSha" invariant (FR-017).
 *   - the reconciler's DiffResolver wiring (ref/from/to passed correctly), and same-SHA idempotency
 *     ACROSS the watcher + reconciler (NFR-007).
 *
 * Every external is a mock: the Git provider's `verifyWebhook`, the HEAD poller, the diff resolver,
 * and the per-target transport edge. No Git host SDK, no deploy-vendor SDK, no network, no fs.
 */

import { describe, it, expect, vi } from "vitest";
import {
  classifyWatch,
  decideWatch,
  decideWatchAction,
  isRevalidate,
  isRebake,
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
  WebhookDelivery,
  HeadPoller,
  DiffResolver,
  ReRenderAction,
} from "../src/index.js";

// ── fixtures ────────────────────────────────────────────────────────────────

const SECRETS: WatchSecrets = {
  bypassTokenRef: "BYPASS_TOKEN",
  deployHookUrlRef: "DEPLOY_HOOK_URL",
};

/** Knows `content/about.md` grounds `/about` and `content/index.md` grounds `/`. */
const knownGraph: RouteDependencyGraph = {
  isKnownFor: () => true,
  routesForDataKey: (k) =>
    k === "content/about.md" ? ["/about"] : k === "content/index.md" ? ["/"] : [],
};

/** Unknown graph → coarse path fallback (research D4). */
const unknownGraph: RouteDependencyGraph = {
  isKnownFor: () => false,
  routesForDataKey: () => [],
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

function fakeEdge(): WatchEdge & {
  revalidate: ReturnType<typeof vi.fn>;
  triggerRebake: ReturnType<typeof vi.fn>;
  invalidateKeys: ReturnType<typeof vi.fn>;
} {
  return {
    target: "vercel",
    transport: "github-push-webhook",
    decide: (p) => decideWatch(p, knownGraph, SECRETS),
    revalidate: vi.fn(async () => {}),
    triggerRebake: vi.fn(async () => {}),
    invalidateKeys: vi.fn(async () => {}),
  };
}

function delivery(p: PushEvent, headers: Record<string, string> = { "x-hub-signature-256": "sha256=deadbeef" }): WebhookDelivery {
  return { headers, body: new TextEncoder().encode(JSON.stringify({ head_commit: p.headSha })), push: p };
}

// ── classify / decideAction — v2 edge cases (Table 39) ────────────────────────

describe("classifyWatch — v2 edge cases (§15.4 Table 39)", () => {
  it("a REMOVED content file under an existing route ⇒ content + that route invalidated", () => {
    const c = classifyWatch(
      push({ files: { added: [], modified: [], removed: ["content/about.md"] } }),
      knownGraph,
    );
    expect(c.class).toBe("content");
    expect(c.touchedRoutes).toEqual(["/about"]);
    expect(c.changedDataKeys).toEqual(["content/about.md"]);
  });

  it("added + modified + removed across the same route de-dupe to one data key + one route", () => {
    const c = classifyWatch(
      push({
        files: { added: ["content/about.md"], modified: ["content/about.md"], removed: ["content/about.md"] },
      }),
      knownGraph,
    );
    expect(c.class).toBe("content");
    expect(c.changedDataKeys).toEqual(["content/about.md"]);
    expect(c.touchedRoutes).toEqual(["/about"]);
  });

  it("a non-content, non-structural top-level file ⇒ structural (new-route, safety)", () => {
    const c = classifyWatch(
      push({ files: { added: ["README.md"], modified: [], removed: [] } }),
      knownGraph,
    );
    expect(c.class).toBe("structural");
    expect(c.structuralReasons).toContain("new-route");
  });

  it("a .ever/ instruction edit defaults to STRUCTURAL for safety (research D2)", () => {
    const c = classifyWatch(
      push({ files: { added: [], modified: [".ever/instructions/tone.md"], removed: [] } }),
      knownGraph,
    );
    expect(c.class).toBe("structural");
    expect(c.structuralReasons).toContain("instructions");
  });

  it("Windows-style backslash paths normalise to POSIX before classification", () => {
    const c = classifyWatch(
      push({ files: { added: [], modified: ["content\\about.md"], removed: [] } }),
      knownGraph,
    );
    expect(c.class).toBe("content");
    expect(c.changedDataKeys).toEqual(["content/about.md"]);
    expect(c.touchedRoutes).toEqual(["/about"]);
  });

  it("coarse fallback maps content/index.md → / (root) when the graph is unknown", () => {
    const c = classifyWatch(
      push({ files: { added: [], modified: ["content/index.md"], removed: [] } }),
      unknownGraph,
    );
    expect(c.class).toBe("content");
    expect(c.touchedRoutes).toEqual(["/"]);
  });
});

describe("decideWatchAction — the standalone action mapping (FR-005/FR-006)", () => {
  it("decideWatchAction(content classification) ⇒ revalidate with precise tags + dataVersion", () => {
    const p = push({ headSha: "vX", files: { added: [], modified: ["content/about.md"], removed: [] } });
    const action = decideWatchAction(p, classifyWatch(p, knownGraph), SECRETS);
    expect(isRevalidate(action)).toBe(true);
    if (!isRevalidate(action)) throw new Error("unreachable");
    expect(action.tags).toEqual(["data:content/about.md"]);
    expect(action.dataVersion).toBe("vX");
  });

  it("decideWatchAction(structural classification) ⇒ rebake by NAME, never inlining the URL", () => {
    const p = push({ headSha: "vX", files: { added: [], modified: [".ever/kit/hero.tsx"], removed: [] } });
    const action = decideWatchAction(p, classifyWatch(p, knownGraph), SECRETS);
    expect(isRebake(action)).toBe(true);
    if (!isRebake(action)) throw new Error("unreachable");
    expect(action.deployHookRef).toBe("DEPLOY_HOOK_URL");
    // The secret VALUE is never present anywhere on the action — only the NAME ref (FR-014).
    expect(JSON.stringify(action)).not.toContain("http");
  });

  it("the two action kinds are mutually exclusive under the type guards", () => {
    const reval = decideWatch(push({ files: { added: [], modified: ["content/about.md"], removed: [] } }), knownGraph, SECRETS);
    const rebake = decideWatch(push({ files: { added: [], modified: ["ever.yml"], removed: [] } }), knownGraph, SECRETS);
    expect(isRevalidate(reval)).toBe(true);
    expect(isRebake(reval)).toBe(false);
    expect(isRebake(rebake)).toBe(true);
    expect(isRevalidate(rebake)).toBe(false);
  });
});

// ── watcher — VERIFY-FIRST ORDERING (FR-015) ──────────────────────────────────

describe("RuntimeWatcher — verify is the HARD precondition, ordered BEFORE classify/act (FR-015)", () => {
  it("REJECTS a bad-HMAC delivery and NEVER touches the dependency graph (classify never runs)", async () => {
    const edge = fakeEdge();
    const verifier: WebhookVerifier = { verifyWebhook: vi.fn(async () => false) };
    // Spy the graph: if classify ran, it would consult isKnownFor / routesForDataKey.
    const spyGraph: RouteDependencyGraph = {
      isKnownFor: vi.fn(() => true),
      routesForDataKey: vi.fn(() => ["/about"]),
    };
    const w = new RuntimeWatcher({ verifier, edge, deps: spyGraph, secrets: SECRETS });

    const out = await w.handle(delivery(push({ files: { added: [], modified: ["content/about.md"], removed: [] } })));

    expect(out).toEqual({ status: "rejected", reason: "unverified" });
    expect(spyGraph.isKnownFor).not.toHaveBeenCalled();
    expect(spyGraph.routesForDataKey).not.toHaveBeenCalled();
    expect(edge.revalidate).not.toHaveBeenCalled();
    expect(edge.triggerRebake).not.toHaveBeenCalled();
  });

  it("verifyWebhook is invoked with the RAW body bytes BEFORE the transport (call order)", async () => {
    const order: string[] = [];
    const edge = fakeEdge();
    edge.revalidate.mockImplementation(async () => { order.push("revalidate"); });
    const body = new TextEncoder().encode('{"raw":true}');
    const verifier: WebhookVerifier = {
      verifyWebhook: vi.fn(async (_h, b) => { order.push("verify"); expect(b).toBe(body); return true; }),
    };
    const w = new RuntimeWatcher({ verifier, edge, deps: knownGraph, secrets: SECRETS });

    const d: WebhookDelivery = {
      headers: { "x-hub-signature-256": "sha256=abc" },
      body,
      push: push({ files: { added: [], modified: ["content/about.md"], removed: [] } }),
    };
    const out = await w.handle(d);

    expect(out.status).toBe("acted");
    expect(order).toEqual(["verify", "revalidate"]); // verify STRICTLY first
    expect(verifier.verifyWebhook).toHaveBeenCalledWith(d.headers, body);
  });

  it("supports a SYNCHRONOUS verifier (verifyWebhook may return a boolean, not a Promise)", async () => {
    const edge = fakeEdge();
    const verifier: WebhookVerifier = { verifyWebhook: () => true };
    const w = new RuntimeWatcher({ verifier, edge, deps: knownGraph, secrets: SECRETS });

    const out = await w.handle(delivery(push({ files: { added: [], modified: ["content/about.md"], removed: [] } })));
    expect(out.status).toBe("acted");
    expect(edge.revalidate).toHaveBeenCalledOnce();
  });

  it("a verified MIXED push ⇒ rebake (highest-cost) fires; revalidate does NOT (FR-020)", async () => {
    const edge = fakeEdge();
    const verifier: WebhookVerifier = { verifyWebhook: async () => true };
    const last = new InMemoryLastRenderedSha("old");
    const w = new RuntimeWatcher({ verifier, edge, deps: knownGraph, secrets: SECRETS, lastRendered: last });

    const out = await w.handle(
      delivery(push({ headSha: "mix", files: { added: [], modified: ["content/about.md", "ever.yml"], removed: [] } })),
    );

    expect(out.status).toBe("acted");
    if (out.status !== "acted") throw new Error("unreachable");
    expect(isRebake(out.action)).toBe(true);
    expect(edge.triggerRebake).toHaveBeenCalledOnce();
    expect(edge.revalidate).not.toHaveBeenCalled();
    expect(await last.current()).toBe("mix"); // baseline advances on the accepted rebake (FR-017)
  });

  it("a verified CONTENT push does NOT advance LastRenderedSha — freshness, not baked head (FR-017)", async () => {
    const edge = fakeEdge();
    const verifier: WebhookVerifier = { verifyWebhook: async () => true };
    const last = new InMemoryLastRenderedSha("old-head");
    const w = new RuntimeWatcher({ verifier, edge, deps: knownGraph, secrets: SECRETS, lastRendered: last });

    await w.handle(delivery(push({ headSha: "content-head", files: { added: [], modified: ["content/about.md"], removed: [] } })));

    expect(edge.revalidate).toHaveBeenCalledOnce();
    expect(await last.current()).toBe("old-head"); // unchanged — a content revalidate does not advance
  });

  it("without invalidateKeys/cacheDriver a content revalidate still succeeds (optional in-place purge)", async () => {
    const edge = fakeEdge();
    // Drop the optional in-place invalidation hook — a Vercel ISR edge has no KV to purge.
    delete (edge as { invalidateKeys?: unknown }).invalidateKeys;
    const verifier: WebhookVerifier = { verifyWebhook: async () => true };
    const w = new RuntimeWatcher({ verifier, edge, deps: knownGraph, secrets: SECRETS }); // no cacheDriver

    const out = await w.handle(delivery(push({ files: { added: [], modified: ["content/about.md"], removed: [] } })));
    expect(out.status).toBe("acted");
    expect(edge.revalidate).toHaveBeenCalledOnce();
  });
});

// ── reconciler — DiffResolver wiring + idempotency across triggers (FR-016/FR-017, NFR-007) ──

describe("Reconciler — DiffResolver wiring + cross-trigger idempotency (FR-016/NFR-007)", () => {
  const ref = "refs/heads/main";

  it("on drift, the diff resolver is asked for from=baseline → to=HEAD on the tracked ref (FR-016)", async () => {
    const edge = fakeEdge();
    const poller: HeadPoller = { dataVersion: vi.fn(async () => "head-new") };
    const missed = push({ headSha: "head-new", files: { added: [], modified: ["ever.yml"], removed: [] } });
    const diff = vi.fn(async () => missed);
    const diffResolver: DiffResolver = { diff };
    const r = new Reconciler({
      poller,
      diffResolver,
      lastRendered: new InMemoryLastRenderedSha("head-old"),
      edge,
      deps: knownGraph,
      secrets: SECRETS,
      ref,
    });

    await r.reconcileOnce();

    expect(poller.dataVersion).toHaveBeenCalledWith(ref);
    expect(diff).toHaveBeenCalledWith({ ref, from: "head-old", to: "head-new" });
  });

  it("a webhook then a reconciler pass for the SAME structural SHA ⇒ second pass is a no-op (NFR-007)", async () => {
    const edge = fakeEdge();
    const verifier: WebhookVerifier = { verifyWebhook: async () => true };
    const last = new InMemoryLastRenderedSha("old");
    const w = new RuntimeWatcher({ verifier, edge, deps: knownGraph, secrets: SECRETS, lastRendered: last });

    // (1) the webhook handles the structural push and advances the baseline to "new".
    await w.handle(delivery(push({ headSha: "new", files: { added: [], modified: ["ever.yml"], removed: [] } })));
    expect(edge.triggerRebake).toHaveBeenCalledOnce();
    expect(await last.current()).toBe("new");

    // (2) the reconciler then polls — HEAD already == last-rendered ⇒ no second rebake (idempotent).
    const poller: HeadPoller = { dataVersion: async () => "new" };
    const r = new Reconciler({
      poller,
      diffResolver: { diff: vi.fn(async () => push({ headSha: "new" })) },
      lastRendered: last,
      edge,
      deps: knownGraph,
      secrets: SECRETS,
      ref,
    });
    const res = await r.reconcileOnce();

    expect(res.drifted).toBe(false);
    expect(edge.triggerRebake).toHaveBeenCalledOnce(); // STILL once — the reconciler did not re-fire
  });

  it("reconciler reproduces the SAME action a webhook would for the same missed push (NFR-007)", async () => {
    const missed = push({ headSha: "head-new", files: { added: [], modified: ["content/about.md"], removed: [] } });

    // What the webhook would have decided (the shared decision):
    const webhookAction: ReRenderAction = decideWatch(missed, knownGraph, SECRETS);

    // What the reconciler decides off the reconstructed diff:
    const edge = fakeEdge();
    const r = new Reconciler({
      poller: { dataVersion: async () => "head-new" },
      diffResolver: { diff: async () => missed },
      lastRendered: new InMemoryLastRenderedSha("head-old"),
      edge,
      deps: knownGraph,
      secrets: SECRETS,
      ref,
    });
    const res = await r.reconcileOnce();
    expect(res.drifted).toBe(true);
    if (!res.drifted) throw new Error("unreachable");
    expect(res.action).toEqual(webhookAction); // byte-identical to the missed webhook's action
  });

  it("first-run reconcile from an EMPTY baseline still detects drift and reconciles", async () => {
    const edge = fakeEdge();
    const missed = push({ headSha: "genesis", files: { added: ["content/about.md"], modified: [], removed: [] } });
    const r = new Reconciler({
      poller: { dataVersion: async () => "genesis" },
      diffResolver: { diff: async () => missed },
      lastRendered: new InMemoryLastRenderedSha(""), // empty: never rendered yet
      edge,
      deps: knownGraph,
      secrets: SECRETS,
      ref,
    });
    const res = await r.reconcileOnce();
    expect(res.drifted).toBe(true);
    if (!res.drifted) throw new Error("unreachable");
    expect(res.to).toBe("genesis");
  });
});

// ── M1 depth — now REALIZED (additive opt-in; the safety default is unchanged) ─────────────

/**
 * A graph that records which routes each `.ever/instructions/` file grounds — the basis for the
 * FINER instruction threshold (research D2). `tone.md` grounds `/about` + `/`; `voice.md` grounds
 * just `/about`; an unknown/global instruction grounds NOTHING (forces the safety-default re-bake).
 * Content keys keep the baseline mapping so the existing classify cases are unaffected.
 */
const instructionGraph: RouteDependencyGraph = {
  isKnownFor: () => true,
  routesForDataKey: (k) =>
    k === ".ever/instructions/tone.md"
      ? ["/about", "/"]
      : k === ".ever/instructions/voice.md"
        ? ["/about"]
        : k === "content/about.md"
          ? ["/about"]
          : [],
};

describe("watch v2 — M1 finer .ever/instructions threshold (research D2)", () => {
  it("M1: finer .ever/instructions threshold — revalidate-affected instead of full re-bake (research D2)", () => {
    const p = push({
      headSha: "vIns",
      files: { added: [], modified: [".ever/instructions/tone.md"], removed: [] },
    });

    // DEFAULT (no opt-in) is the safety default — escalate to a full re-bake (unchanged, §15.4).
    const safe = classifyWatch(p, instructionGraph);
    expect(safe.class).toBe("structural");
    expect(safe.structuralReasons).toContain("instructions");
    expect(isRebake(decideWatch(p, instructionGraph, SECRETS))).toBe(true);

    // OPT-IN: an instruction edit the graph maps to known routes ⇒ a precise REVALIDATE-AFFECTED over
    // EXACTLY those routes, NOT a re-bake (no build, no redeploy — FR-005).
    const narrowed = classifyWatch(p, instructionGraph, { instructionsRevalidate: true });
    expect(narrowed.class).toBe("content");
    expect(narrowed.structuralReasons).toBeUndefined();
    expect([...narrowed.touchedRoutes].sort()).toEqual(["/", "/about"]);

    const action = decideWatch(p, instructionGraph, SECRETS, { instructionsRevalidate: true });
    expect(isRevalidate(action)).toBe(true);
    if (!isRevalidate(action)) throw new Error("unreachable");
    expect([...action.paths].sort()).toEqual(["/", "/about"]); // by ROUTE (instructions have no data key)
    expect(action.tags).toEqual([]);
    expect(action.dataVersion).toBe("vIns");
    expect(JSON.stringify(action)).not.toContain("http"); // still no inlined deploy-hook URL (FR-014)
  });

  it("M1: a global/unknown instruction (maps to NO route) keeps the safety-default re-bake even when opted in", () => {
    // `.ever/instructions/global.md` grounds no route in the graph ⇒ we cannot prove its blast radius,
    // so the finer threshold must NOT narrow — it falls back to a full re-bake (never under-invalidate, D4).
    const p = push({ files: { added: [], modified: [".ever/instructions/global.md"], removed: [] } });
    const c = classifyWatch(p, instructionGraph, { instructionsRevalidate: true });
    expect(c.class).toBe("structural");
    expect(c.structuralReasons).toContain("instructions");
    expect(isRebake(decideWatch(p, instructionGraph, SECRETS, { instructionsRevalidate: true }))).toBe(true);
  });

  it("M1: an instruction edit MIXED with a content edit is NOT narrowed — only an instruction-CONFINED diff is", () => {
    // The finer threshold applies only to a diff confined to instructions; a content file alongside it
    // means the normal Table-39 path runs (here: content + the safety-default `instructions` ⇒ mixed).
    const p = push({
      files: { added: [], modified: [".ever/instructions/tone.md", "content/about.md"], removed: [] },
    });
    const c = classifyWatch(p, instructionGraph, { instructionsRevalidate: true });
    expect(c.class).toBe("mixed");
    expect(c.structuralReasons).toContain("instructions");
    expect(c.changedDataKeys).toEqual(["content/about.md"]);
  });
});

describe("watch v2 — M1 mixed commit may additionally revalidate touched routes (spec Edge Cases)", () => {
  it("M1: mixed commit may additionally revalidate touched routes alongside the re-bake (spec Edge Cases)", () => {
    const p = push({
      headSha: "vMix",
      files: { added: [], modified: ["content/about.md", "ever.yml"], removed: [] },
    });

    // DEFAULT (no opt-in): a mixed push is rebake-ONLY — no rider revalidate (unchanged, FR-020).
    const plain = decideWatch(p, knownGraph, SECRETS);
    expect(isRebake(plain)).toBe(true);
    if (!isRebake(plain)) throw new Error("unreachable");
    expect(plain.alsoRevalidate).toBeUndefined();

    // OPT-IN: the re-bake ADDITIONALLY carries a precise revalidate over the touched content routes.
    const action = decideWatch(p, knownGraph, SECRETS, { mixedAlsoRevalidate: true });
    expect(isRebake(action)).toBe(true);
    if (!isRebake(action)) throw new Error("unreachable");
    // The re-bake itself is intact: by NAME, the right head, no inlined URL (FR-006/FR-014).
    expect(action.deployHookRef).toBe("DEPLOY_HOOK_URL");
    expect(action.forSha).toBe("vMix");
    expect(JSON.stringify(action)).not.toContain("http");
    // AND a precise revalidate rides alongside it — exactly the touched content route + data key (FR-007).
    expect(action.alsoRevalidate).toBeDefined();
    const rider = action.alsoRevalidate!;
    expect(isRevalidate(rider)).toBe(true);
    expect(rider.tags).toEqual(["data:content/about.md"]);
    expect(rider.paths).toEqual(["/about"]);
    expect(rider.dataVersion).toBe("vMix");
  });

  it("M1: a PURE-structural push (no content touched) carries NO rider even when opted in", () => {
    // Nothing to revalidate when the diff touched only structural files — the re-bake covers it (FR-020).
    const p = push({ files: { added: [], modified: ["ever.yml", ".ever/kit/hero.tsx"], removed: [] } });
    const action = decideWatch(p, knownGraph, SECRETS, { mixedAlsoRevalidate: true });
    expect(isRebake(action)).toBe(true);
    if (!isRebake(action)) throw new Error("unreachable");
    expect(action.alsoRevalidate).toBeUndefined();
  });

  it("M1: the watcher applies the rider — a verified mixed push re-bakes AND revalidates the touched routes", async () => {
    const edge = fakeEdge();
    const verifier: WebhookVerifier = { verifyWebhook: async () => true };
    const last = new InMemoryLastRenderedSha("old");
    // Wire the edge's decision to the opt-in so the mixed re-bake carries the rider end-to-end.
    edge.decide = (pp) => decideWatch(pp, knownGraph, SECRETS, { mixedAlsoRevalidate: true });
    const w = new RuntimeWatcher({
      verifier,
      edge,
      deps: knownGraph,
      secrets: SECRETS,
      lastRendered: last,
      classifyOptions: { mixedAlsoRevalidate: true },
    });

    const out = await w.handle(
      delivery(push({ headSha: "mix2", files: { added: [], modified: ["content/about.md", "ever.yml"], removed: [] } })),
    );

    expect(out.status).toBe("acted");
    if (out.status !== "acted") throw new Error("unreachable");
    expect(isRebake(out.action)).toBe(true);
    expect(edge.triggerRebake).toHaveBeenCalledOnce(); // the re-bake still fires (FR-020)
    expect(edge.revalidate).toHaveBeenCalledOnce(); // AND the rider revalidate fires alongside it (M1)
    expect(edge.revalidate).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "revalidate", tags: ["data:content/about.md"], paths: ["/about"] }),
    );
    expect(await last.current()).toBe("mix2"); // baseline still advances on the accepted re-bake (FR-017)
  });
});
