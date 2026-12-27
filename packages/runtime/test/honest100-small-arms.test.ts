/**
 * Branch coverage for the small, well-isolated real-logic arms the existing suites leave open:
 * lazy accessors/getters, error subclasses, defense-in-depth exhaustiveness guards (driven via a cast
 * so the OBSERVABLE fail-closed behaviour is asserted, not ignored), and a handful of error-path arms.
 *
 * Every external is in-process; node fs work uses a REAL temp dir under the OS temp root (cleaned up).
 * No credentials, no network. Grouped by source file.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  // errors
  ManifestMissError,
  // budget
  scopeKeyFor,
  // links
  ManifestResolver,
  SpeculativePreGenerator,
  // tier-routing
  ModelRouter,
  RenderTier,
  // traffic
  TierRatioMeter,
  // demand
  defaultDemandSpool,
  defaultDemandHarvester,
  FsEverStore,
  // channels
  createHttpKind,
  createWebhookKind,
  // governance
  applyPosture,
  createAuditor,
  primitiveToCapability,
  // trace
  withSpan,
  withSyncSpan,
  // cache
  UnstorageCacheProvider,
  // placement
  resolveBoundary,
  // providers
  collectAgentStream,
} from "../src/index.js";
import type { RouteManifest, RenderPlan } from "../src/index.js";

// ── errors.ts — ManifestMissError ─────────────────────────────────────────────

describe("ManifestMissError", () => {
  it("carries the offending route and a manifest-miss code", () => {
    const err = new ManifestMissError("/missing");
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("ManifestMissError");
    expect(err.toRoute).toBe("/missing");
    expect(err.message).toContain("/missing");
  });
});

// ── budget.ts — scopeKeyFor default arm (unknown scope → undefined) ────────────

describe("scopeKeyFor", () => {
  it("resolves client/route/global keys and returns undefined for an unrecognized scope", () => {
    expect(scopeKeyFor("client", { client: "c1" })).toBe("client:c1");
    expect(scopeKeyFor("client", {})).toBeUndefined();
    expect(scopeKeyFor("route", { route: "/r" })).toBe("route:/r");
    expect(scopeKeyFor("route", {})).toBeUndefined();
    expect(scopeKeyFor("global", {})).toBe("global");
    // the defensive default arm: an unknown scope never resolves a key (no accidental breach).
    expect(scopeKeyFor("nonsense" as unknown as Parameters<typeof scopeKeyFor>[0], { client: "c" })).toBeUndefined();
  });
});

// ── links/manifest.ts — the version getter ────────────────────────────────────

describe("ManifestResolver.version", () => {
  it("exposes the underlying manifest version", () => {
    const manifest: RouteManifest = { version: "v42", routes: [{ pattern: "/", parameterized: false }] };
    const resolver = new ManifestResolver(manifest);
    expect(resolver.version).toBe("v42");
    expect(resolver.resolves("/")).toBe(true);
  });
});

// ── tier-routing/model-routing.ts — smallModel / largeModel ───────────────────

describe("ModelRouter.smallModel / largeModel", () => {
  it("returns the Tier-2 / Tier-3 model ids from the configured map", () => {
    const router = new ModelRouter({
      [RenderTier.TemplateFill]: "small-model",
      [RenderTier.Synthesis]: "large-model",
    });
    expect(router.smallModel()).toBe("small-model");
    expect(router.largeModel()).toBe("large-model");
  });

  it("returns undefined when a tier has no configured model", () => {
    expect(new ModelRouter().smallModel()).toBeUndefined();
  });
});

// ── traffic/tier-ratio.ts — total() + reset() ─────────────────────────────────

describe("TierRatioMeter.total / reset", () => {
  it("total() counts every recorded signal; reset() clears the histogram", () => {
    const meter = new TierRatioMeter();
    expect(meter.total()).toBe(0);
    meter.record({ tier: RenderTier.Prebaked });
    meter.record({ tier: RenderTier.Synthesis });
    expect(meter.total()).toBe(2);
    meter.reset();
    expect(meter.total()).toBe(0);
    expect(meter.report().total).toBe(0);
  });
});

// ── demand/harvest.ts — the default harvester accessors ───────────────────────

describe("defaultDemandSpool / defaultDemandHarvester", () => {
  it("expose the module-level default harvester's spool sink and harvester", () => {
    const spool = defaultDemandSpool();
    expect(spool).toBeDefined();
    expect(typeof spool.drain).toBe("function");
    const harvester = defaultDemandHarvester();
    expect(harvester).toBeDefined();
    expect(harvester.sink).toBe(spool); // the default harvester's sink IS the default spool
  });
});

// ── demand/store.ts — FsEverStore path getters (REAL temp dir) ─────────────────

describe("FsEverStore path getters", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "ever-rt-store-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("manifestPath / ledgerPath / gapsPath resolve under the everDir", () => {
    const store = new FsEverStore({ everDir: dir });
    expect(store.manifestPath).toContain(dir);
    expect(store.manifestPath).toContain("manifest.json");
    expect(store.ledgerPath).toContain("ledger.json");
    expect(store.gapsPath).toContain("gaps.jsonl");
  });
});

// ── channels/kinds/http.ts — bodyOf arms (invalid JSON; non-string body) ──────

const anonStrategy = { kind: "anon", authenticate: () => ({ result: "authenticated" as const, principal: {} }) };

describe("createHttpKind — normalize over malformed and non-string bodies", () => {
  it("keeps a non-JSON string body verbatim as the text part (the JSON.parse catch arm)", async () => {
    const kind = createHttpKind({ authStrategies: [anonStrategy] });
    const msg = await kind.normalize({ body: "this is not json {" });
    const part = msg.parts.find((p) => p.type === "text");
    expect(part && part.type === "text" && part.text).toBe("this is not json {");
  });

  it("normalizes a request with NO string body to an empty text part (the non-string arm)", async () => {
    const kind = createHttpKind({ authStrategies: [anonStrategy] });
    const msg = await kind.normalize({ body: { not: "a string" } });
    const part = msg.parts.find((p) => p.type === "text");
    expect(part && part.type === "text" && part.text).toBe("");
  });
});

// ── channels/kinds/webhook.ts — verify arms + normalize non-JSON ──────────────

describe("createWebhookKind — verify fail-closed arms + normalize", () => {
  it("a declared secret with NO resolver fails closed (verify → false)", async () => {
    const kind = createWebhookKind({
      authStrategies: [anonStrategy],
      secretName: "WEBHOOK_SECRET",
      // no `secrets` resolver supplied
    });
    expect(kind.verify).toBeDefined();
    const ok = await kind.verify!({ body: "{}", headers: {} });
    expect(ok).toBe(false);
  });

  it("verify returns false on a same-length but non-hex signature (safeEqualHex try/catch)", async () => {
    const kind = createWebhookKind({
      authStrategies: [anonStrategy],
      secretName: "WEBHOOK_SECRET",
      secrets: (name) => (name === "WEBHOOK_SECRET" ? "shhh" : undefined),
      now: () => 1000,
      toleranceSeconds: 300,
    });
    // The computed HMAC-SHA256 hex is 64 chars; supply a 64-char NON-hex signature so the early
    // length guard passes but Buffer.from(sig,'hex') decodes to a shorter buffer → timingSafeEqual
    // throws on the buffer-length mismatch → the safeEqualHex catch arm returns false.
    const sameLenNonHex = "z".repeat(64);
    const ok = await kind.verify!({
      body: "{}",
      headers: { "x-timestamp": "1000", "x-signature": sameLenNonHex },
    });
    expect(ok).toBe(false);
  });

  it("normalize keeps a non-JSON body string as the text part", async () => {
    const kind = createWebhookKind({ authStrategies: [anonStrategy] });
    const msg = kind.normalize({ body: "plain text payload" });
    const part = msg.parts.find((p) => p.type === "text");
    expect(part && part.type === "text" && part.text).toBe("plain text payload");
  });
});

// ── governance/apply-posture.ts — exhaustiveness default (cast) ────────────────

describe("applyPosture — the disposition exhaustiveness guard fails closed", () => {
  it("an UNKNOWN gate disposition denies a non-allowed access with an attributable reason", async () => {
    const denyGate = {
      async check() {
        return { allow: false, reason: "not-listed" };
      },
    };
    // a posture carrying an unrecognized disposition → the `default` arm of dispositionGate.
    const posture = {
      tier: "standard",
      gateDisposition: "made-up-disposition",
      permissionModeDefault: "default",
      toolScopeEnforced: false,
      auditMandated: false,
      killSwitchEnabled: false,
    } as unknown as Parameters<typeof applyPosture>[0];
    const applied = applyPosture(posture, { gate: denyGate });
    const decision = await applied.gate.check({ kind: "tool", tool: "fetch" });
    expect(decision.allow).toBe(false);
    expect(decision.reason).toContain("unknown-disposition");
  });
});

// ── governance/audit.ts — memory capability + emit + the unknown-access throw ──

describe("primitiveToCapability + createAuditor.emit", () => {
  it("maps a memory primitive access to a memory capability", () => {
    const cap = primitiveToCapability({ kind: "memory", op: "read", path: "notes/a.md" });
    expect(cap).toEqual({ kind: "memory", op: "read", path: "notes/a.md" });
  });

  it("throws on an unknown primitive access kind (the exhaustiveness guard)", () => {
    expect(() =>
      primitiveToCapability({ kind: "nope" } as unknown as Parameters<typeof primitiveToCapability>[0]),
    ).toThrow(/unknown primitive access/);
  });

  it("a mandated auditor's emit() writes the event straight to the sink", async () => {
    const written: unknown[] = [];
    const sink = { async write(e: unknown) { written.push(e); } };
    const posture = {
      tier: "high",
      gateDisposition: "deny-by-default",
      permissionModeDefault: "default",
      toolScopeEnforced: true,
      auditMandated: true,
      killSwitchEnabled: true,
    } as unknown as Parameters<typeof createAuditor>[0];
    const auditor = createAuditor(posture, { sink });
    expect(auditor.mandated).toBe(true);
    const event = {
      actor: "agent",
      capability: { kind: "tool" as const, tool: "fetch" },
      decision: "allow" as const,
      reason: "ok",
      at: new Date().toISOString(),
    };
    await auditor.emit(event);
    expect(written).toEqual([event]);
  });
});

// ── trace/telemetry.ts — withSpan records + rethrows on a throwing fn ──────────

describe("withSpan", () => {
  it("records the exception on the span and rethrows when the function throws", async () => {
    const recorded: unknown[] = [];
    const ended: boolean[] = [];
    const telemetry = {
      startSpan() {
        return {
          recordException(e: unknown) { recorded.push(e); },
          setAttribute() {},
          end() { ended.push(true); },
        };
      },
    } as unknown as Parameters<typeof withSpan>[0];
    // withSpan is async (`return await fn(span)`); a throwing fn rejects after recordException + end.
    await expect(
      withSpan(telemetry, "op", {}, async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow(/boom/);
    expect(recorded).toHaveLength(1);
    expect(ended).toEqual([true]); // the finally still ended the span
  });

  it("withSyncSpan records the exception on the span and rethrows when the sync fn throws", () => {
    const recorded: unknown[] = [];
    const ended: boolean[] = [];
    const telemetry = {
      startSpan() {
        return {
          recordException(e: unknown) { recorded.push(e); },
          setAttribute() {},
          end() { ended.push(true); },
        };
      },
    } as unknown as Parameters<typeof withSyncSpan>[0];
    expect(() =>
      withSyncSpan(telemetry, "op", {}, () => {
        throw new Error("sync-boom");
      }),
    ).toThrow(/sync-boom/);
    expect(recorded).toHaveLength(1);
    expect(ended).toEqual([true]); // the finally still ended the span
  });
});

// ── cache/unstorage-cache.ts — TTL expiry + removeExact + L2 tag invalidation ─

describe("UnstorageCacheProvider — TTL expiry, removeExact, L2 tag invalidation", () => {
  const plan: RenderPlan = { kind: "html", html: "<p>x</p>", tier: 0 } as unknown as RenderPlan;

  it("getExact drops and returns undefined for an expired entry", async () => {
    const cache = new UnstorageCacheProvider();
    await cache.setExact("k1", plan, { ttlSeconds: -1 }); // already expired (expiresAt in the past)
    expect(await cache.getExact("k1")).toBeUndefined();
    // and it was removed, so a second get is also undefined (no resurrection).
    expect(await cache.getExact("k1")).toBeUndefined();
  });

  it("removeExact deletes an L1 entry", async () => {
    const cache = new UnstorageCacheProvider();
    await cache.setExact("k2", plan);
    expect(await cache.getExact("k2")).toBeDefined();
    await cache.removeExact("k2");
    expect(await cache.getExact("k2")).toBeUndefined();
  });

  it("invalidateTags removes matching L2 (vector) entries and counts them", async () => {
    const cache = new UnstorageCacheProvider();
    await cache.indexSemantic([0.1, 0.2], plan, { namespace: "ns", dataVersion: "dv", tags: ["t1"] });
    await cache.indexSemantic([0.3, 0.4], plan, { namespace: "ns", dataVersion: "dv", tags: ["t2"] });
    const removed = await cache.invalidateTags(["t1"]);
    expect(removed).toBe(1);
    // the t2 entry survives; a search at its vector still matches.
    const hit = await cache.searchSemantic([0.3, 0.4], { namespace: "ns", dataVersion: "dv", minSimilarity: 0 });
    expect(hit).toBeDefined();
  });
});

// ── links/pre-generate.ts — reset(): clears the dedupe set ─────────────────────

describe("SpeculativePreGenerator.reset", () => {
  it("clears the per-epoch dedupe set (and optionally the demand fold)", () => {
    const pregen = new SpeculativePreGenerator({
      fetch: async () => new Response("ok"),
      manifest: { resolves: () => true, version: "v1" } as unknown as ConstructorParameters<typeof SpeculativePreGenerator>[0]["manifest"],
    });
    // reset must be callable with no args (default keep-demand) and with { demand: true }.
    expect(() => pregen.reset()).not.toThrow();
    expect(() => pregen.reset({ demand: true })).not.toThrow();
  });
});

// ── links/pre-generate.ts — schedule(): the FAILURE arm of the detached pre-gen task ───────────────
//
// `schedule()` registers `this.run(route).then(onOk, onFail)`. The existing e2e suites only ever drive
// the SUCCESS arm (`onSpeculated({ ok: true })`) — a speculative pre-gen that rejects is never forced,
// so the REJECT callback (`onSpeculated({ ok: false })`) was never executed by any test. A genuine,
// real-logic gap: a speculation whose pre-gen throws (e.g. a transient generation failure) must (a) be
// SWALLOWED so it never rejects onto the detached task / the hot path (Principle 4, NFR-006), and
// (b) still emit the failure observability event so telemetry sees the miss. This test forces a hot
// route's eligible link to pre-generate via a THROWING `preGenerate` seam and asserts both.
describe("SpeculativePreGenerator.schedule — a rejected pre-gen swallows + reports ok:false (FR-030)", () => {
  it("fires onSpeculated({ ok: false }) and never rejects the detached task when preGenerate throws", async () => {
    const speculated: Array<{ route: string; ok: boolean }> = [];
    const pregen = new SpeculativePreGenerator({
      // Eligible for every candidate (the manifest gate passes; the FAILURE is downstream in preGenerate).
      manifest: {
        resolves: () => true,
        version: "v1",
        preGenerate: (next: string) => ({ eligible: true, route: next }),
      } as unknown as ConstructorParameters<typeof SpeculativePreGenerator>[0]["manifest"],
      // The pre-gen ITSELF rejects — the transient-generation-failure path the reject arm guards.
      preGenerate: async () => {
        throw new Error("transient pre-gen failure");
      },
      // Speculate off the very first served signal so the test is deterministic + fast.
      config: { demandThreshold: 1, maxPerServe: 4 },
      events: { onSpeculated: (info) => speculated.push(info) },
    });

    // One served signal for a hot route that emits one resolved next-route link → schedules a pre-gen.
    pregen.onServed({
      route: "/jobs",
      routeKeyFamily: "/jobs#list",
      intent: "list" as unknown as Parameters<typeof pregen.onServed>[0]["intent"],
      tier: RenderTier.Cached,
      cacheHit: "miss" as unknown as Parameters<typeof pregen.onServed>[0]["cacheHit"],
      generationCostMs: 0,
      links: ["/about"],
      at: new Date().toISOString(),
    });

    // settle() awaits the detached task. It MUST NOT reject (the failure is swallowed by the reject arm).
    await expect(pregen.settle()).resolves.toBeUndefined();

    // The reject arm reported the failure exactly once, as a miss for the speculated route.
    expect(speculated).toEqual([{ route: "/about", ok: false }]);
  });
});

// ── providers.ts — signalAbortReason: a pre-aborted signal with NO reason ─────

describe("collectAgentStream — a pre-aborted signal throws (signalAbortReason arms)", () => {
  const noopAgent = {
    async generate() {
      return {} as never;
    },
    async *stream() {
      yield {} as never;
    },
  };

  it("throws the signal's reason when one is present (pre-aborted)", async () => {
    const controller = new AbortController();
    controller.abort(new Error("caller-cancelled"));
    await expect(
      collectAgentStream(noopAgent as unknown as Parameters<typeof collectAgentStream>[0], {} as never, {
        signal: controller.signal,
      }),
    ).rejects.toThrow(/caller-cancelled/);
  });

  it("throws a generic AbortError when the aborted signal carries NO reason", async () => {
    // a signal-shaped object that is aborted but exposes no `reason` → the generic AbortError arm.
    const bareSignal = { aborted: true } as unknown as AbortSignal;
    await expect(
      collectAgentStream(noopAgent as unknown as Parameters<typeof collectAgentStream>[0], {} as never, {
        signal: bareSignal,
      }),
    ).rejects.toThrow(/aborted/);
  });
});

// ── placement/ladder.ts — worker-quickjs without WASM falls to the server ──────

describe("resolveBoundary — worker-quickjs requires WASM to instantiate (branch)", () => {
  it("falls to the server when the device cannot instantiate QuickJS (no wasm)", () => {
    const result = resolveBoundary("allow-worker-quickjs", { worker: true, wasm: false });
    expect(result).toEqual({ kind: "fall-to-server" });
  });

  it("returns the quickjs boundary when WASM is available", () => {
    const result = resolveBoundary("allow-worker-quickjs", { worker: true, wasm: true });
    expect(result).toEqual({ kind: "boundary", boundary: "worker-quickjs" });
  });
});
