/**
 * 014-shadow-mode T044/T055/T056 — the `0 shadow` verbs RESOLVE the booted @ever-zero/shadow plugin's
 * `ShadowRuntime` bundle from the kernel registry via `ShadowRuntimeRef` (NFR-008; closes the
 * `TODO(M2-integration)` seams). This drives the UNMODIFIED, shipped `loadProgressData` / `resolveDeps`
 * / `resolveGate` seams over a REAL kernel `Registry` that binds the ref to a REAL bundle — proving the
 * verbs read/promote/demote against the SAME durable store the runtime branch (T042) persists to.
 *
 * The bundle's store IS the durable corpus + parity series the proxy/observe loop writes; here we seed
 * it directly (the same `createShadowRuntime` the plugin's `provides` factory yields), bind it behind
 * the ref, and assert each verb reaches it. Creds-free (in-memory unstorage), no model, no network.
 *
 * Also pins the ADDITIVE fallback: when no `shadow` plugin is bound (`ctx.resolved` empty/null), each
 * seam degrades to its prior empty-in-memory default rather than failing.
 */

import { describe, expect, it } from "vitest";
import { Registry } from "@ever-zero/kernel";
import {
  createShadowRuntime,
  ShadowRuntimeRef,
  type ShadowRuntime,
} from "@ever-zero/shadow";
import type { LearnedRoute, ParityScore } from "@ever-zero/core/shadow";
import ShadowProgress, { type ShadowProgressData } from "../../src/commands/shadow/progress.js";
import ShadowDemote, { type ShadowDemoteDeps } from "../../src/commands/shadow/demote.js";
import ShadowPromote, { type ShadowPromoteGate } from "../../src/commands/shadow/promote.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";

const oclifConfig = { runHook: async () => ({ successes: [], failures: [] }) } as never;

/**
 * A CommandContext whose `resolved.registry` is a REAL kernel Registry that binds `ShadowRuntimeRef`
 * to the supplied bundle — the exact shape the booted @ever-zero/shadow plugin produces. When `bundle` is
 * null, `resolved` is null (boot skipped / no shadow plugin) so the seams take the additive fallback.
 */
function makeCtx(bundle: ShadowRuntime | null, over: Partial<CommandContext> = {}): CommandContext {
  let resolved: CommandContext["resolved"] = null;
  if (bundle) {
    const registry = new Registry();
    // The @ever-zero/shadow `ShadowRuntimeRef` is a @ever-zero/plugin ProviderRef; the kernel registry brands its
    // own structurally-equivalent ProviderRef (same token id) — the cast mirrors the production resolver.
    registry.bind(ShadowRuntimeRef as never, bundle as never);
    resolved = { registry } as unknown as CommandContext["resolved"];
  }
  return {
    cwd: "/repo",
    isEverRepo: true,
    repo: {} as never,
    agent: null,
    agentOffline: false,
    resolved,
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
    tenantId: "default",
    kind: "read",
    state: "eligible",
    extractedData: {},
    candidateKitSchemas: [],
    candidateTools: [],
    visitorClasses: [{ id: "anon", authenticated: false, tenantId: "default" }],
    ...over,
  };
}

function score(routePattern: string, contentParity: number): ParityScore {
  return { routePattern, tenantId: "default", contentParity, latencyVsOrigin: 0.4, scoredAt: "2026-06-16T00:00:00.000Z" };
}

/** Drive a command's shipped `oneShot` (NO seam override — the real resolution path runs). */
function run(cmd: { argv?: unknown }, ctx: CommandContext): Promise<VerbResult> {
  return (cmd as unknown as { oneShot(c: CommandContext): Promise<VerbResult> }).oneShot(ctx);
}

describe("014 T055 · `0 shadow progress` resolves the booted bundle's durable store (ShadowRuntimeRef)", () => {
  it("reads the learned routes + parity the bundle's store holds (the runtime-persisted corpus)", async () => {
    // A bundle whose store the proxy/observe loop would have populated — here seeded directly.
    const bundle = createShadowRuntime({ bar: { minContentParity: 0.9, requireBoundDataSource: false } });
    await bundle.storage.putRoute(route("/products", { state: "cutover" }));
    await bundle.storage.putRoute(route("/cart", { kind: "mutation", state: "excluded" }));
    await bundle.storage.appendParity(score("/products", 0.96));

    // The SHIPPED progress command (no seam override) resolves the bundle from ctx.resolved.
    const result = await run(new ShadowProgress([], oclifConfig), makeCtx(bundle));
    expect(result.ok).toBe(true);
    const out = result.output as {
      tenantId: string;
      learnedRoutes: Array<{ routePattern: string; state: string }>;
      mutationRoutes: string[];
      perRoute: Array<{ routePattern: string; contentParity: number | null }>;
    };
    expect(out.tenantId).toBe("default");
    expect(out.learnedRoutes.map((r) => r.routePattern)).toEqual(["/cart", "/products"]);
    expect(out.mutationRoutes).toEqual(["/cart"]); // default-denied, never replayed
    expect(out.perRoute.find((r) => r.routePattern === "/products")!.contentParity).toBe(0.96);
  });

  it("FALLBACK: with no shadow plugin bound (resolved=null) it degrades to an empty in-memory store", async () => {
    const result = await run(new ShadowProgress([], oclifConfig), makeCtx(null));
    expect(result.ok).toBe(true);
    const out = result.output as { learnedRoutes: unknown[]; tenantId: string };
    expect(out.tenantId).toBe("default");
    expect(out.learnedRoutes).toHaveLength(0); // empty default — no failure
  });
});

describe("014 T056 · `0 shadow demote` reverses a REAL cut-over on the booted bundle's store", () => {
  it("demotes a cut-over route on the resolved bundle (a genuine durable side effect)", async () => {
    const bundle = createShadowRuntime();
    await bundle.storage.putRoute(route("/products", { state: "cutover" }));

    const result = await run(new ShadowDemote(["/products"], oclifConfig), makeCtx(bundle));
    expect(result.ok).toBe(true);
    const out = result.output as { wasCutover: boolean; state: string | null };
    expect(out.wasCutover).toBe(true);
    expect(out.state).toBe("eligible");
    // The bundle's OWN store flipped — the resolution reached the real durable store, not a fresh one.
    const after = (await bundle.storage.getRoutes("default")).find((r) => r.routePattern === "/products")!;
    expect(after.state).toBe("eligible");
  });

  it("FALLBACK: no shadow plugin bound → a fresh in-memory controller (benign no-op on an unknown route)", async () => {
    const result = await run(new ShadowDemote(["/never-learned"], oclifConfig), makeCtx(null));
    const out = result.output as { wasCutover: boolean; state: string | null };
    expect(out.wasCutover).toBe(false);
    expect(out.state).toBeNull();
  });
});

describe("014 T044a · `0 shadow promote` enforces the bundle's parity gate (ShadowRuntimeRef)", () => {
  it("promotes an eligible route + REFUSES a below-bar route, both against the resolved bundle's store", async () => {
    const bundle = createShadowRuntime({ bar: { minContentParity: 0.9, requireBoundDataSource: false } });
    await bundle.storage.putRoute(route("/products"));
    await bundle.storage.appendParity(score("/products", 0.96)); // clears 0.9
    await bundle.storage.putRoute(route("/search"));
    await bundle.storage.appendParity(score("/search", 0.71)); // below 0.9

    // The SHIPPED promote command (no resolveGate override) builds the gate from the resolved bundle.
    const result = await run(new ShadowPromote(["/products", "/search", "/cart"], oclifConfig), makeCtx(bundle));
    expect(result.ok).toBe(true);
    const out = result.output as {
      cutovers: Array<{ routePattern: string }>;
      refused: Array<{ routePattern: string; reason: string }>;
      excludedMutations: string[];
    };
    // /products cleared the bar → cut over on the bundle's store; /search refused; /cart excluded.
    expect(out.cutovers.map((c) => c.routePattern)).toEqual(["/products"]);
    expect(out.refused.map((r) => r.routePattern)).toEqual(["/search"]);
    expect(out.refused[0]!.reason).toMatch(/bar|eligib/i);
    expect(out.excludedMutations).toEqual(["/cart"]);

    // The gate's promote flipped the bundle's OWN store route to cut-over (a real side effect).
    const after = (await bundle.storage.getRoutes("default")).find((r) => r.routePattern === "/products")!;
    expect(after.state).toBe("cutover");
    const search = (await bundle.storage.getRoutes("default")).find((r) => r.routePattern === "/search")!;
    expect(search.state).not.toBe("cutover");
  });

  it("FALLBACK: no shadow plugin bound → the surface-only path records the cut-over with no parity gate", async () => {
    const result = await run(new ShadowPromote(["/products"], oclifConfig), makeCtx(null));
    expect(result.ok).toBe(true);
    const out = result.output as { cutovers: Array<{ routePattern: string }>; refused: unknown[] };
    expect(out.cutovers.map((c) => c.routePattern)).toEqual(["/products"]); // recorded, no gate
    expect(out.refused).toHaveLength(0);
  });
});
