/**
 * `0 shadow progress` (tasks.md T055; FR-018; §71.3) — the progress report reads the @ever-zero/shadow
 * runtime store and reports learned routes, per-route parity + latency, and the mutation exclusions
 * ("/cart — mutation, never replayed"). This drives the REAL `oneShot` over a REAL @ever-zero/shadow
 * `ShadowStorage` (in-memory unstorage — the SAME `createShadowStorage` the plugin's own tests use),
 * pre-seeded via the command's `loadProgressData` seam. No model, no network, no credential.
 *
 *   - progress → learnedRoutes (kind/state) + latest parity/latency per route + mutationRoutes;
 *   - --parity → the FULL per-route parity TIME-SERIES (every score, not just the latest);
 *   - --dump-corpus → the observed request/response pairs;
 *   - OUTSIDE an Ever Zero repo → error:"not-an-ever-repo" + exit 2 (the repo gate).
 */

import { describe, expect, it } from "vitest";
import ShadowProgress, { type ShadowProgressData } from "../../src/commands/shadow/progress.js";
import { createShadowStorage, type ShadowStorage } from "@ever-zero/shadow";
import type { LearnedRoute, ParityScore, RequestResponsePair } from "@ever-zero/core/shadow";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";

const TENANT = "default";
const oclifConfig = { runHook: async () => ({ successes: [], failures: [] }) } as never;

/** A minimal Ever Zero-repo CommandContext (the verb reads only `isEverRepo` before the seam). */
function makeCtx(over: Partial<CommandContext> = {}): CommandContext {
  return {
    cwd: "/repo",
    isEverRepo: true,
    repo: {} as never,
    agent: null,
    agentOffline: false,
    resolved: {} as never,
    journal: {} as never,
    git: {} as never,
    config: {},
    profile: null,
    log: () => {},
    ...over,
  };
}

function route(routePattern: string, over: Partial<LearnedRoute> = {}): LearnedRoute {
  return {
    routePattern,
    tenantId: TENANT,
    kind: "read",
    state: "shadowing",
    extractedData: {},
    candidateKitSchemas: [],
    candidateTools: [],
    visitorClasses: [{ id: "anon", authenticated: false, tenantId: TENANT }],
    ...over,
  };
}

function score(routePattern: string, contentParity: number, scoredAt: string): ParityScore {
  return { routePattern, tenantId: TENANT, contentParity, latencyVsOrigin: 0.4, scoredAt };
}

function pair(routePattern: string, method: string): RequestResponsePair {
  return {
    id: `${routePattern}:${method}`,
    tenantId: TENANT,
    routePattern,
    request: {
      url: `https://shop.example.com${routePattern}`,
      params: {},
      headers: {},
      method,
      visitorClass: { id: "anon", authenticated: false, tenantId: TENANT },
    },
    response: { status: 200, bodyKind: "html", body: "<html></html>" },
    upstreamCallIds: [],
    observedAt: "2026-06-16T00:00:00.000Z",
    piiStripped: true,
  };
}

/**
 * A ShadowProgress subclass whose `loadProgressData` seam returns a REAL @ever-zero/shadow store pre-seeded
 * by the test. Everything else (the report assembly in `oneShot`) is the genuine shipped path.
 */
class SeededProgress extends ShadowProgress {
  constructor(
    argv: string[],
    private readonly seeded: ShadowStorage,
  ) {
    super(argv, oclifConfig);
  }
  protected override loadProgressData(): Promise<ShadowProgressData> {
    return Promise.resolve({ tenantId: TENANT, storage: this.seeded });
  }
}

async function seedStore(): Promise<ShadowStorage> {
  const storage = createShadowStorage({ tenantId: TENANT });
  // Two read routes (one scored over time), and a mutation route (excluded, never scored).
  await storage.putRoute(route("/products", { state: "cutover" }));
  await storage.putRoute(route("/search", { state: "shadowing" }));
  await storage.putRoute(route("/cart", { kind: "mutation", state: "excluded" }));
  // A parity TIME-SERIES for /products (two scores) + one for /search.
  await storage.appendParity(score("/products", 0.94, "2026-06-16T00:00:00.000Z"));
  await storage.appendParity(score("/products", 0.96, "2026-06-16T01:00:00.000Z"));
  await storage.appendParity(score("/search", 0.71, "2026-06-16T00:30:00.000Z"));
  // A small observed corpus (for --dump-corpus).
  await storage.putPair(pair("/products", "GET"));
  await storage.putPair(pair("/cart", "POST"));
  return storage;
}

function run(cmd: ShadowProgress, ctx: CommandContext): Promise<VerbResult> {
  return (cmd as unknown as { oneShot(c: CommandContext): Promise<VerbResult> }).oneShot(ctx);
}

describe("0 shadow progress — learned routes + per-route parity/latency + mutation exclusions (T055/FR-018)", () => {
  it("reports learned routes (kind/state), the LATEST parity per route, and mutation exclusions", async () => {
    const storage = await seedStore();
    const result = await run(new SeededProgress([], storage), makeCtx());
    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    const out = result.output as {
      phase: string;
      learnedRoutes: Array<{ routePattern: string; kind: string; state: string }>;
      parity: ParityScore[];
      mutationRoutes: string[];
      perRoute: Array<{ routePattern: string; contentParity: number | null; mutation: boolean }>;
    };
    expect(out.phase).toBe("shadow:progress");

    // Learned routes are reported (sorted, deterministic): /cart, /products, /search.
    expect(out.learnedRoutes.map((r) => r.routePattern)).toEqual(["/cart", "/products", "/search"]);
    expect(out.learnedRoutes.find((r) => r.routePattern === "/products")!.state).toBe("cutover");

    // The mutation route is reported as an exclusion (line 4968 "/cart — mutation, never replayed").
    expect(out.mutationRoutes).toEqual(["/cart"]);

    // Default (no --parity): the LATEST score per scored route only — /products 0.96 (not 0.94), /search 0.71.
    const products = out.perRoute.find((r) => r.routePattern === "/products")!;
    expect(products.contentParity).toBe(0.96);
    expect(products.mutation).toBe(false);
    // The mutation route carries NO score (never replayed — FR-013).
    expect(out.perRoute.find((r) => r.routePattern === "/cart")!.contentParity).toBeNull();
    // `parity` (latest-only) holds exactly one score per scored route: /products(latest) + /search.
    expect(out.parity).toHaveLength(2);
    expect(out.parity.find((p) => p.routePattern === "/products")!.contentParity).toBe(0.96);
  });

  it("--parity includes the FULL per-route time-series (every score, not just the latest)", async () => {
    const storage = await seedStore();
    const result = await run(new SeededProgress(["--parity"], storage), makeCtx());
    const out = result.output as { parity: ParityScore[] };
    // /products has TWO scores + /search has one ⇒ three in the full series (FR-010/FR-018 time-series).
    expect(out.parity).toHaveLength(3);
    const productsScores = out.parity.filter((p) => p.routePattern === "/products").map((p) => p.contentParity);
    expect(productsScores).toEqual([0.94, 0.96]);
  });

  it("--dump-corpus includes the observed request/response pairs", async () => {
    const storage = await seedStore();
    const result = await run(new SeededProgress(["--dump-corpus"], storage), makeCtx());
    const out = result.output as {
      corpus?: { pairCount: number; pairs: Array<{ routePattern: string; method: string; status: number }> };
    };
    expect(out.corpus).toBeDefined();
    expect(out.corpus!.pairCount).toBe(2);
    const methods = out.corpus!.pairs.map((p) => `${p.method} ${p.routePattern}`).sort();
    expect(methods).toEqual(["GET /products", "POST /cart"]);
  });

  it("WITHOUT --dump-corpus the corpus is omitted (read-only, minimal report)", async () => {
    const storage = await seedStore();
    const result = await run(new SeededProgress([], storage), makeCtx());
    expect((result.output as Record<string, unknown>).corpus).toBeUndefined();
  });

  it("OUTSIDE an Ever Zero repo → error:'not-an-ever-repo' + exit 2 (the repo gate)", async () => {
    const storage = createShadowStorage({ tenantId: TENANT });
    const result = await run(new SeededProgress([], storage), makeCtx({ isEverRepo: false }));
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(2);
    expect((result.output as Record<string, unknown>).error).toBe("not-an-ever-repo");
  });
});
