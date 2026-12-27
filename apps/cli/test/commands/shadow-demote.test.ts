/**
 * `0 shadow demote <route>` (tasks.md T056; NFR-004; §71.3 §5e) — reverse a cut-over so the route
 * returns to the origin. This drives the REAL `oneShot` over a REAL @ever-zero/shadow `CutoverController`
 * + `ShadowStorage` (in-memory unstorage — the SAME factories the plugin's own tests use), pre-seeded
 * via the command's `resolveDeps` seam. No model, no network, no credential.
 *
 *   - demote a cut-over route → wasCutover:true, state returns to "eligible" (re-promotable);
 *   - demote a route that is NOT cut over → benign no-op (wasCutover:false);
 *   - demote an unknown route → benign no-op (state:null);
 *   - missing arg → error:"usage" + exit 2;
 *   - OUTSIDE an Ever Zero repo → error:"not-an-ever-repo" + exit 2.
 */

import { describe, expect, it } from "vitest";
import ShadowDemote, { type ShadowDemoteDeps } from "../../src/commands/shadow/demote.js";
import { createShadowStorage, createCutoverController, type ShadowStorage } from "@ever-zero/shadow";
import { CUTOVER_BAR_DEFAULT, type LearnedRoute } from "@ever-zero/core/shadow";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";

const TENANT = "default";
const oclifConfig = { runHook: async () => ({ successes: [], failures: [] }) } as never;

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
    state: "cutover",
    extractedData: {},
    candidateKitSchemas: [],
    candidateTools: [],
    visitorClasses: [{ id: "anon", authenticated: false, tenantId: TENANT }],
    ...over,
  };
}

/** A ShadowDemote subclass whose `resolveDeps` seam returns a REAL controller + store seeded by the test. */
class SeededDemote extends ShadowDemote {
  constructor(
    argv: string[],
    private readonly seeded: ShadowStorage,
  ) {
    super(argv, oclifConfig);
  }
  protected override resolveDeps(): Promise<ShadowDemoteDeps> {
    const controller = createCutoverController({
      storage: this.seeded,
      tenantId: TENANT,
      bar: CUTOVER_BAR_DEFAULT,
    });
    return Promise.resolve({ tenantId: TENANT, storage: this.seeded, controller });
  }
}

function run(cmd: ShadowDemote, ctx: CommandContext): Promise<VerbResult> {
  return (cmd as unknown as { oneShot(c: CommandContext): Promise<VerbResult> }).oneShot(ctx);
}

describe("0 shadow demote — reverse a cut-over back to the origin (T056/NFR-004)", () => {
  it("demotes a cut-over route → wasCutover:true and the route returns to 'eligible' (re-promotable)", async () => {
    const storage = createShadowStorage({ tenantId: TENANT });
    await storage.putRoute(route("/products", { state: "cutover" }));

    const result = await run(new SeededDemote(["/products"], storage), makeCtx());
    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    const out = result.output as {
      phase: string;
      route: string;
      wasCutover: boolean;
      state: string | null;
      reversible: boolean;
    };
    expect(out.phase).toBe("shadow:demote");
    expect(out.route).toBe("/products");
    expect(out.wasCutover).toBe(true);
    // It returns to `eligible` — it still cleared the bar, so the owner can re-promote (NFR-004).
    expect(out.state).toBe("eligible");
    expect(out.reversible).toBe(true);

    // The store actually flipped the route off cut-over (REAL controller side effect, not a stub).
    const after = (await storage.getRoutes(TENANT)).find((r) => r.routePattern === "/products")!;
    expect(after.state).not.toBe("cutover");
    expect(after.state).toBe("eligible");
  });

  it("demoting a route that is NOT cut over is a benign no-op (wasCutover:false)", async () => {
    const storage = createShadowStorage({ tenantId: TENANT });
    await storage.putRoute(route("/about", { state: "eligible" }));
    const result = await run(new SeededDemote(["/about"], storage), makeCtx());
    const out = result.output as { wasCutover: boolean; state: string | null };
    expect(out.wasCutover).toBe(false);
    expect(out.state).toBe("eligible"); // unchanged
  });

  it("demoting an UNKNOWN route is a benign no-op (state:null)", async () => {
    const storage = createShadowStorage({ tenantId: TENANT });
    const result = await run(new SeededDemote(["/never-learned"], storage), makeCtx());
    const out = result.output as { wasCutover: boolean; state: string | null };
    expect(out.wasCutover).toBe(false);
    expect(out.state).toBeNull();
  });

  it("missing route arg → error:'usage' + exit 2", async () => {
    const storage = createShadowStorage({ tenantId: TENANT });
    // A whitespace-only arg trims to empty → usage error (the required-arg parse still yields a value).
    const result = await run(new SeededDemote(["   "], storage), makeCtx());
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(2);
    expect((result.output as Record<string, unknown>).error).toBe("usage");
  });

  it("OUTSIDE an Ever Zero repo → error:'not-an-ever-repo' + exit 2 (the repo gate)", async () => {
    const storage = createShadowStorage({ tenantId: TENANT });
    const result = await run(new SeededDemote(["/products"], storage), makeCtx({ isEverRepo: false }));
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(2);
    expect((result.output as Record<string, unknown>).error).toBe("not-an-ever-repo");
  });
});
