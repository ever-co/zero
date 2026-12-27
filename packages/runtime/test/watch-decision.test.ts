/**
 * Data-repo watch — the ONE shared decision + verify-first watcher + drift reconciler (031, §15.4).
 *
 * Exercises the REAL shared, host-independent decision (classify → decide), the runtime watcher's
 * VERIFY-FIRST gate (FR-015 — no classify/act on an unverified push), and the reconciler's
 * HEAD-vs-last-rendered drift self-heal (FR-016/FR-017). Pure logic + injected fakes — no Git host
 * SDK, no deploy-vendor SDK, no network.
 */

import { describe, it, expect, vi } from "vitest";
import {
  classifyWatch,
  decideWatch,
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
} from "../src/index.js";

// ── fixtures ────────────────────────────────────────────────────────────────

const SECRETS: WatchSecrets = {
  bypassTokenRef: "BYPASS_TOKEN",
  deployHookUrlRef: "DEPLOY_HOOK_URL",
};

/** A dependency graph that knows `content/about.md` grounds `/about`. */
const knownGraph: RouteDependencyGraph = {
  isKnownFor: () => true,
  routesForDataKey: (k) => (k === "content/about.md" ? ["/about"] : []),
};

/** An unknown graph → coarse path fallback (research D4). */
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

// ── classify / decide — the shared host-independent decision (Table 39) ───────

describe("classify — §15.4 Table 39 (pure, host-independent)", () => {
  it("content-only edit under an existing route ⇒ content + precise touched route", () => {
    const c = classifyWatch(push({ files: { added: [], modified: ["content/about.md"], removed: [] } }), knownGraph);
    expect(c.class).toBe("content");
    expect(c.touchedRoutes).toEqual(["/about"]);
    expect(c.changedDataKeys).toEqual(["content/about.md"]);
    expect(c.structuralReasons).toBeUndefined();
  });

  it("a content file under NO existing route ⇒ structural (new-route)", () => {
    const c = classifyWatch(push({ files: { added: ["content/new-thing.md"], modified: [], removed: [] } }), knownGraph);
    expect(c.class).toBe("structural");
    expect(c.structuralReasons).toContain("new-route");
  });

  it("ever.yml / kit / instructions / skills / traffic edits ⇒ structural (their reason)", () => {
    const cases: Array<[string, string]> = [
      ["ever.yml", "ever.yml"],
      [".ever/kit/hero.tsx", "kit-asset"],
      [".ever/instructions/tone.md", "instructions"],
      [".ever/skills/seo.md", "skills"],
      [".ever/traffic/summary.json", "hot-set-shift"],
    ];
    for (const [file, reason] of cases) {
      const c = classifyWatch(push({ files: { added: [], modified: [file], removed: [] } }), knownGraph);
      expect(c.class).toBe("structural");
      expect(c.structuralReasons).toContain(reason as never);
    }
  });

  it("content + structural in one push ⇒ mixed (escalates to structural at decide time, FR-020)", () => {
    const c = classifyWatch(
      push({ files: { added: [], modified: ["content/about.md", "ever.yml"], removed: [] } }),
      knownGraph,
    );
    expect(c.class).toBe("mixed");
  });

  it("unknown graph ⇒ coarse path fallback that over-invalidates (research D4)", () => {
    const c = classifyWatch(
      push({ files: { added: [], modified: ["content/blog/post-1.md"], removed: [] } }),
      unknownGraph,
    );
    expect(c.class).toBe("content");
    expect(c.touchedRoutes).toEqual(["/blog"]);
  });
});

describe("decide — classification → exactly one action (FR-005/FR-006/FR-020)", () => {
  it("content ⇒ revalidate with precise data: tags + paths, keyed off the head SHA (FR-007)", () => {
    const a = decideWatch(push({ headSha: "v9", files: { added: [], modified: ["content/about.md"], removed: [] } }), knownGraph, SECRETS);
    expect(isRevalidate(a)).toBe(true);
    if (!isRevalidate(a)) throw new Error("unreachable");
    expect(a.tags).toEqual(["data:content/about.md"]);
    expect(a.paths).toEqual(["/about"]);
    expect(a.dataVersion).toBe("v9");
  });

  it("structural ⇒ rebake by deployHookRef NAME (never the URL) advancing forSha (FR-014/FR-017)", () => {
    const a = decideWatch(push({ headSha: "v9", files: { added: [], modified: ["ever.yml"], removed: [] } }), knownGraph, SECRETS);
    expect(isRebake(a)).toBe(true);
    if (!isRebake(a)) throw new Error("unreachable");
    expect(a.deployHookRef).toBe("DEPLOY_HOOK_URL");
    expect(a.forSha).toBe("v9");
  });

  it("mixed escalates to rebake — the highest-cost action wins (FR-020)", () => {
    const a = decideWatch(push({ files: { added: [], modified: ["content/about.md", "ever.yml"], removed: [] } }), knownGraph, SECRETS);
    expect(isRebake(a)).toBe(true);
  });

  it("same head SHA ⇒ same action (idempotent input→output, NFR-007)", () => {
    const p = push({ headSha: "v9", files: { added: [], modified: ["content/about.md"], removed: [] } });
    expect(decideWatch(p, knownGraph, SECRETS)).toEqual(decideWatch(p, knownGraph, SECRETS));
  });
});

// ── watcher — VERIFY-FIRST (FR-015), then decide, then act ────────────────────

describe("RuntimeWatcher — verify-first gate (FR-015)", () => {
  function delivery(p: PushEvent): WebhookDelivery {
    return { headers: { "x-hub-signature-256": "sha256=…" }, body: new TextEncoder().encode("{}"), push: p };
  }

  it("an UNVERIFIED push is rejected and NEVER classified or acted on (FR-015)", async () => {
    const edge = fakeEdge();
    const verifier: WebhookVerifier = { verifyWebhook: vi.fn(async () => false) };
    const w = new RuntimeWatcher({ verifier, edge, deps: knownGraph, secrets: SECRETS });

    const out = await w.handle(delivery(push({ files: { added: [], modified: ["content/about.md"], removed: [] } })));

    expect(out).toEqual({ status: "rejected", reason: "unverified" });
    expect(verifier.verifyWebhook).toHaveBeenCalledOnce();
    expect(edge.revalidate).not.toHaveBeenCalled();
    expect(edge.triggerRebake).not.toHaveBeenCalled();
  });

  it("a VERIFIED content push ⇒ revalidate transport fires (FR-005); no rebake", async () => {
    const edge = fakeEdge();
    const verifier: WebhookVerifier = { verifyWebhook: async () => true };
    const w = new RuntimeWatcher({ verifier, edge, deps: knownGraph, secrets: SECRETS, cacheDriver: "cf-kv" });

    const out = await w.handle(delivery(push({ files: { added: [], modified: ["content/about.md"], removed: [] } })));

    expect(out.status).toBe("acted");
    expect(edge.revalidate).toHaveBeenCalledOnce();
    expect(edge.triggerRebake).not.toHaveBeenCalled();
    // CF/VPS edges also invalidate the affected keys in place (§15.3 c/d, FR-011).
    expect(edge.invalidateKeys).toHaveBeenCalledWith(["data:content/about.md", "/about"], "cf-kv");
  });

  it("a VERIFIED structural push ⇒ rebake fires + advances LastRenderedSha (FR-006/FR-017)", async () => {
    const edge = fakeEdge();
    const verifier: WebhookVerifier = { verifyWebhook: async () => true };
    const last = new InMemoryLastRenderedSha("old");
    const w = new RuntimeWatcher({ verifier, edge, deps: knownGraph, secrets: SECRETS, lastRendered: last });

    const out = await w.handle(delivery(push({ headSha: "new", files: { added: [], modified: ["ever.yml"], removed: [] } })));

    expect(out.status).toBe("acted");
    expect(edge.triggerRebake).toHaveBeenCalledOnce();
    expect(await last.current()).toBe("new"); // advanced only after the rebake was accepted (FR-017)
  });
});

// ── reconciler — HEAD-vs-last-rendered drift self-heal (FR-016/FR-017) ─────────

describe("Reconciler — missed-webhook drift self-heal (FR-016/FR-017)", () => {
  const ref = "refs/heads/main";

  function diffResolver(p: PushEvent): DiffResolver {
    return { diff: vi.fn(async () => p) };
  }

  it("no drift (HEAD == last-rendered) ⇒ no-op (NFR-007)", async () => {
    const edge = fakeEdge();
    const poller: HeadPoller = { dataVersion: async () => "same" };
    const r = new Reconciler({
      poller,
      diffResolver: diffResolver(push({})),
      lastRendered: new InMemoryLastRenderedSha("same"),
      edge,
      deps: knownGraph,
      secrets: SECRETS,
      ref,
    });

    const res = await r.reconcileOnce();
    expect(res.drifted).toBe(false);
    expect(edge.revalidate).not.toHaveBeenCalled();
    expect(edge.triggerRebake).not.toHaveBeenCalled();
  });

  it("drift on a missed STRUCTURAL push ⇒ runs the SAME classify-and-act + advances baseline (FR-016/FR-017)", async () => {
    const edge = fakeEdge();
    const poller: HeadPoller = { dataVersion: async () => "head-new" };
    const last = new InMemoryLastRenderedSha("head-old");
    const missed = push({ headSha: "head-new", files: { added: [], modified: ["ever.yml"], removed: [] } });
    const r = new Reconciler({
      poller,
      diffResolver: diffResolver(missed),
      lastRendered: last,
      edge,
      deps: knownGraph,
      secrets: SECRETS,
      ref,
    });

    const res = await r.reconcileOnce();
    expect(res.drifted).toBe(true);
    if (!res.drifted) throw new Error("unreachable");
    expect(isRebake(res.action)).toBe(true);
    expect(res.to).toBe("head-new");
    expect(edge.triggerRebake).toHaveBeenCalledOnce();
    expect(await last.current()).toBe("head-new"); // advanced after acceptance (FR-017)
  });

  it("drift on a missed CONTENT push ⇒ revalidate (no baked-head advance; freshness only)", async () => {
    const edge = fakeEdge();
    const poller: HeadPoller = { dataVersion: async () => "head-new" };
    const last = new InMemoryLastRenderedSha("head-old");
    const missed = push({ headSha: "head-new", files: { added: [], modified: ["content/about.md"], removed: [] } });
    const r = new Reconciler({
      poller,
      diffResolver: diffResolver(missed),
      lastRendered: last,
      edge,
      deps: knownGraph,
      secrets: SECRETS,
      ref,
    });

    const res = await r.reconcileOnce();
    expect(res.drifted).toBe(true);
    if (!res.drifted) throw new Error("unreachable");
    expect(isRevalidate(res.action)).toBe(true);
    expect(edge.revalidate).toHaveBeenCalledOnce();
    expect(edge.triggerRebake).not.toHaveBeenCalled();
  });
});
