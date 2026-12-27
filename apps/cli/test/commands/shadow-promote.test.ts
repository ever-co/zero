/**
 * `0 shadow promote` route classification (FR-024). A mutation (side-effecting) route is NEVER
 * auto-promoted — it is reported under `excludedMutations`. `isMutationRoute` is the conventional
 * heuristic; the authoritative classifier is the @ever-zero/shadow Learner (default-deny).
 *
 * Plus the ELIGIBILITY GATE (tasks.md T044a; FR-011/FR-023): with a `CutoverController` wired, a route
 * must clear the parity cut-over bar before it is recorded as a cut-over — a below-bar route is REFUSED
 * (reported under `refused`), never cut over. The gate is driven over a REAL @ever-zero/shadow
 * `CutoverController` + `ShadowStorage` (in-memory unstorage), pre-seeded via the command's `resolveGate`
 * seam. The surface-only path (no gate) preserves the prior shipped behavior.
 */

import { describe, expect, it } from "vitest";
import ShadowPromote, {
  isMutationRoute,
  type ShadowPromoteGate,
} from "../../src/commands/shadow/promote.js";
import { createShadowStorage, createCutoverController, type ShadowStorage } from "@ever-zero/shadow";
import type { LearnedRoute, ParityScore, CutoverBar } from "@ever-zero/core/shadow";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";

const TENANT = "default";
const oclifConfig = { runHook: async () => ({ successes: [], failures: [] }) } as never;
const bar: CutoverBar = { minContentParity: 0.9, requireBoundDataSource: false };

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

function lroute(routePattern: string, over: Partial<LearnedRoute> = {}): LearnedRoute {
  return {
    routePattern,
    tenantId: TENANT,
    kind: "read",
    state: "eligible",
    extractedData: {},
    candidateKitSchemas: [],
    candidateTools: [],
    visitorClasses: [{ id: "anon", authenticated: false, tenantId: TENANT }],
    ...over,
  };
}

function lscore(routePattern: string, contentParity: number): ParityScore {
  return { routePattern, tenantId: TENANT, contentParity, latencyVsOrigin: 0.4, scoredAt: "2026-06-16T00:00:00.000Z" };
}

/** A ShadowPromote subclass whose `resolveGate` returns a REAL controller over a test-seeded store. */
class GatedPromote extends ShadowPromote {
  constructor(
    argv: string[],
    private readonly gate: ShadowPromoteGate | null,
  ) {
    super(argv, oclifConfig);
  }
  protected override resolveGate(): Promise<ShadowPromoteGate | null> {
    return Promise.resolve(this.gate);
  }
}

function gateFor(storage: ShadowStorage): ShadowPromoteGate {
  return {
    controller: createCutoverController({ storage, tenantId: TENANT, bar }),
    storage,
    tenantId: TENANT,
  };
}

function run(cmd: ShadowPromote, ctx: CommandContext): Promise<VerbResult> {
  return (cmd as unknown as { oneShot(c: CommandContext): Promise<VerbResult> }).oneShot(ctx);
}

describe("isMutationRoute — never auto-promote a mutation route (FR-024)", () => {
  it.each([
    "/cart",
    "/checkout",
    "/login",
    "/logout",
    "/signup",
    "/account/settings",
    "/order/123",
    "/payment/confirm",
  ])("flags the mutation route %s", (route) => {
    expect(isMutationRoute(route)).toBe(true);
  });

  it("is case-insensitive", () => {
    expect(isMutationRoute("/Checkout")).toBe(true);
    expect(isMutationRoute("/LOGIN")).toBe(true);
  });

  it.each(["/products", "/product/42", "/blog/hello-world", "/about", "/"])(
    "does NOT flag the read route %s",
    (route) => {
      expect(isMutationRoute(route)).toBe(false);
    },
  );
});

describe("0 shadow promote — eligibility gate refuses a below-bar route (T044a/FR-011/FR-023)", () => {
  it("promotes an ELIGIBLE route (parity clears the bar): recorded as a cut-over, origin retained as fallback", async () => {
    const storage = createShadowStorage({ tenantId: TENANT });
    await storage.putRoute(lroute("/products"));
    await storage.appendParity(lscore("/products", 0.96)); // clears the 0.9 bar

    const result = await run(new GatedPromote(["/products"], gateFor(storage)), makeCtx());
    expect(result.ok).toBe(true);
    const out = result.output as {
      phase: string;
      cutovers: Array<{ routePattern: string; originFallback: boolean; reversible: boolean; promotedBy: string }>;
      excludedMutations: string[];
      refused: Array<{ routePattern: string; reason: string }>;
    };
    expect(out.phase).toBe("shadow:promote");
    expect(out.cutovers).toHaveLength(1);
    expect(out.cutovers[0]!.routePattern).toBe("/products");
    expect(out.cutovers[0]!.originFallback).toBe(true);
    expect(out.cutovers[0]!.reversible).toBe(true);
    expect(out.refused).toHaveLength(0);

    // The REAL controller flipped the store route to cut-over (a genuine side effect, not a stub).
    const after = (await storage.getRoutes(TENANT)).find((r) => r.routePattern === "/products")!;
    expect(after.state).toBe("cutover");
  });

  it("REFUSES a below-bar route (/search 0.71 < 0.9): reported under `refused`, NEVER cut over", async () => {
    const storage = createShadowStorage({ tenantId: TENANT });
    await storage.putRoute(lroute("/search"));
    await storage.appendParity(lscore("/search", 0.71)); // below the 0.9 bar

    const result = await run(new GatedPromote(["/search"], gateFor(storage)), makeCtx());
    expect(result.ok).toBe(true);
    const out = result.output as {
      cutovers: unknown[];
      refused: Array<{ routePattern: string; reason: string }>;
    };
    // It was refused, not cut over.
    expect(out.cutovers).toHaveLength(0);
    expect(out.refused).toHaveLength(1);
    expect(out.refused[0]!.routePattern).toBe("/search");
    expect(out.refused[0]!.reason).toMatch(/bar|eligib/i);

    // The store route was NOT flipped to cut-over (the gate held).
    const after = (await storage.getRoutes(TENANT)).find((r) => r.routePattern === "/search")!;
    expect(after.state).not.toBe("cutover");
  });

  it("a mixed batch: eligible route cut over, below-bar refused, mutation excluded — all in one result", async () => {
    const storage = createShadowStorage({ tenantId: TENANT });
    await storage.putRoute(lroute("/products"));
    await storage.appendParity(lscore("/products", 0.96));
    await storage.putRoute(lroute("/search"));
    await storage.appendParity(lscore("/search", 0.71));

    const result = await run(new GatedPromote(["/products", "/search", "/cart"], gateFor(storage)), makeCtx());
    const out = result.output as {
      cutovers: Array<{ routePattern: string }>;
      excludedMutations: string[];
      refused: Array<{ routePattern: string }>;
    };
    expect(out.cutovers.map((c) => c.routePattern)).toEqual(["/products"]);
    expect(out.refused.map((r) => r.routePattern)).toEqual(["/search"]);
    // /cart is excluded by isMutationRoute BEFORE the gate even runs (FR-024).
    expect(out.excludedMutations).toEqual(["/cart"]);
  });

  it("SURFACE-ONLY path (no gate wired) preserves the prior shipped behavior: records the cut-over, empty `refused`", async () => {
    // The default shipped `resolveGate` returns null → no parity gate; the verb records the cut-over.
    const result = await run(new GatedPromote(["/products"], null), makeCtx());
    expect(result.ok).toBe(true);
    const out = result.output as {
      cutovers: Array<{ routePattern: string; originFallback: boolean }>;
      excludedMutations: string[];
      refused: unknown[];
    };
    expect(out.cutovers).toHaveLength(1);
    expect(out.cutovers[0]!.routePattern).toBe("/products");
    expect(out.cutovers[0]!.originFallback).toBe(true);
    expect(out.refused).toHaveLength(0);
    expect(out.excludedMutations).toHaveLength(0);
  });

  it("mutation routes are still excluded under the gate path (FR-024, before any eligibility check)", async () => {
    const storage = createShadowStorage({ tenantId: TENANT });
    const result = await run(new GatedPromote(["/checkout", "/cart"], gateFor(storage)), makeCtx());
    const out = result.output as { excludedMutations: string[]; cutovers: unknown[]; refused: unknown[] };
    expect(out.excludedMutations.sort()).toEqual(["/cart", "/checkout"]);
    expect(out.cutovers).toHaveLength(0);
    expect(out.refused).toHaveLength(0);
  });

  it("OUTSIDE an Ever Zero repo → error:'not-an-ever-repo' + exit 2 (the repo gate, before any promotion)", async () => {
    const result = await run(new GatedPromote(["/products"], null), makeCtx({ isEverRepo: false }));
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(2);
    expect((result.output as Record<string, unknown>).error).toBe("not-an-ever-repo");
  });
});
