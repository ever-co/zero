/**
 * WHOLE-FLOW HTTP e2e: the REAL §58 policy gate + the REAL bounded sandbox run through
 * createRuntime().handle() on the Tier-3 codegen path (016 FR-001/004/005/010/018, Acceptance
 * 2/3/5/6; 026 FR-005 default; 029 §9.3).
 *
 * The gap this closes (P2 CR-3 / CR-5): the default gate (`analyzeSource` via `defaultPolicyGate`) and
 * the default bounded `node:vm` sandbox (`runBounded` via `defaultSandbox`) are REAL-unit-tested in
 * @ever-zero/runtime + @ever-zero/core, but every e2e touching them on the Tier-3 path drove the heal controller
 * with the seams in isolation — the REAL defaults were never proven HOSTILE-artifact → SERVED-safe-
 * fallback through a real `createRuntime().handle()` (a real `Request` → a real 200 `Response`). This
 * suite is that whole-flow witness: it binds NOTHING but the AgentProvider (an offline-style provider,
 * exactly a creds-free checkout) and lets the REAL default transpile + §58 gate + bounded sandbox run.
 *
 * Creds-free: no model, no network, no sandbox vendor — `quickjs-emscripten` is not installed, so the
 * bounded `node:vm` IS the backend (the documented env-gate).
 */

import { describe, it, expect } from "vitest";
import { createRuntime, RenderTier } from "@ever-zero/runtime";
import type {
  AgentProvider,
  GroundingProvider,
  RenderEngine,
  RenderPlan,
  RouteManifest,
  ResolvedProviders,
  Audience,
  Projection,
} from "@ever-zero/runtime";
import { createDefaultCache } from "@ever-zero/runtime";

const manifest: RouteManifest = {
  version: "1",
  routes: [{ pattern: "/jobs", parameterized: false }],
};

/** A CLEAN, kit-shaped plan the offline provider streams for the Tier-2 exhaustion fallback fill. */
const CLEAN_FALLBACK_PLAN: RenderPlan = {
  ir: { type: "Hero", props: { title: "Safe offline fallback" }, children: [] },
  provenance: [],
  links: [],
};

/**
 * A HOSTILE Tier-3 plan: its prop carries an OFF-ALLOWLIST URL host. The REAL IR→TSX lowering
 * (lowerPlanToTsx) emits that string into the component source as a `data-prop-*` attribute, so the
 * REAL §58 gate (`analyzeSource`, strict profile) rejects it `network-not-allowed` — a genuine hostile
 * reject, not a synthetic marker. (Mirrors the unit `self-heal-seams-real.test.ts` host reject.) The
 * URL string is the witness the served body must NEVER contain.
 */
const HOSTILE_HOST = "https://evil.example.com/exfil";
const HOSTILE_PLAN: RenderPlan = {
  ir: { type: "Card", props: { title: "looks-fine", "data-x": HOSTILE_HOST }, children: [] },
  provenance: [{ uri: "datarepo:facts/fact-1.md", kind: "collection" }],
  links: [],
};

/**
 * A second hostile artifact, off a DIFFERENT off-allowlist host (a distinct `network-not-allowed`
 * witness — CR-5: each reject reason gets a whole-flow witness). The lowering carries the scalar string
 * prop verbatim into the source, so the REAL §58 gate (strict) rejects it on every attempt.
 *
 * NOTE (verified-real finding): only SCALAR STRING props can be injected via the IR→TSX lowering, and a
 * banned CALL spelling like `eval(` sitting inside a JS STRING LITERAL is correctly NOT flagged by the
 * §58 banned-pattern scanner (string contents are data, not code — flagging them would be a false
 * positive). The off-allowlist-HOST rule DOES fire on a URL inside a string literal, so that is the
 * reliable whole-flow gate trigger via a render-plan-lowered prop. The `no-eval` banned-pattern floor is
 * proven on real CODE at the unit level (self-heal-seams-real.test.ts). Hence both whole-flow witnesses
 * here are host rejects.
 */
const HOSTILE_HOST_2 = "https://exfil.attacker.test/beacon";
const HOSTILE_PLAN_2: RenderPlan = {
  ir: { type: "Card", props: { title: "ok", "data-y": HOSTILE_HOST_2 }, children: [] },
  provenance: [{ uri: "datarepo:facts/fact-1.md", kind: "collection" }],
  links: [],
};

/** A CLEAN Tier-3 plan — the control: it clears the REAL gate + sandbox on the first attempt. */
const CLEAN_PLAN: RenderPlan = {
  ir: { type: "Hero", props: { title: "All clear" }, children: [] },
  provenance: [{ uri: "datarepo:facts/fact-1.md", kind: "collection" }],
  links: [],
};

/**
 * An offline-style AgentProvider. `stream()` yields the given Tier-3 plan (the first-pass codegen
 * input) AND is reused by the Tier-2 fallback fill; to keep those distinct, the constructor takes the
 * Tier-3 plan and a fallback plan and routes by call: the FIRST stream() (the synthesis) yields the
 * Tier-3 plan, later stream() calls (the fallback fill) yield the clean fallback plan. `generate()` (the
 * heal regenerate seam) returns the SAME hostile plan so the loop can never repair it → exhausts → the
 * default fallback re-renders Tier-2 with the clean plan.
 */
function offlineAgent(tier3: RenderPlan, fallback: RenderPlan, regenerate?: RenderPlan): AgentProvider {
  let streamCalls = 0;
  return {
    async generate() {
      // The regenerate seam re-prompts here; return the (still-hostile) plan so every retry fails for
      // real — unless an explicit clean `regenerate` is supplied (the heal-recovers control).
      return { plan: (regenerate ?? tier3).ir, schema: {} } as never;
    },
    async *stream() {
      streamCalls += 1;
      // First stream = the synthesis (the Tier-3 first-pass input); later = the Tier-2 fallback fill.
      const plan = streamCalls === 1 ? tier3 : fallback;
      yield { plan } as never;
    },
  } as unknown as AgentProvider;
}

function makeGrounding(): GroundingProvider {
  return {
    async retrieve() {
      return [{ id: "datarepo:facts/fact-1.md", uri: "datarepo:facts/fact-1.md" }] as unknown as never;
    },
  };
}

/**
 * A deterministic RenderEngine that lowers a plan to a body carrying its title + every scalar prop
 * value — so the test can assert the HOSTILE source NEVER reaches the served body (if a hostile plan
 * were ever projected, its prop value WOULD appear here, and the assertion would catch it).
 */
function makeRender(): RenderEngine {
  return {
    kitVersion: "kit-e2e",
    project(plan: RenderPlan, audience: Audience): Projection {
      const ir = plan.ir as { props?: Record<string, unknown> } | undefined;
      const props = ir?.props ?? {};
      const propValues = Object.values(props)
        .filter((v) => typeof v === "string")
        .join("|");
      const text = `audience=${audience};props=${propValues}`;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(text));
          controller.close();
        },
      });
      return { body, contentType: "text/html; charset=utf-8" };
    },
  };
}

function providersFor(agent: AgentProvider): ResolvedProviders {
  return {
    agent,
    grounding: makeGrounding(),
    cache: createDefaultCache(),
    render: makeRender(),
    transformer: { async compile(s: string) { return { module: s, integrity: `sha256-${s.length}` }; } },
  } as unknown as ResolvedProviders;
}

describe("WHOLE-FLOW · REAL §58 gate + bounded sandbox through createRuntime().handle() (CR-3)", () => {
  it("a HOSTILE off-allowlist-host artifact is rejected by the REAL gate → SERVED safe Tier-2 fallback (Acceptance-2, FR-010/018)", async () => {
    // The default heal seams are the REAL §58 gate + bounded sandbox (createRuntime binds them by
    // default). The hostile prop lowers to source carrying the off-allowlist URL → the gate rejects it
    // network-not-allowed on every attempt → the loop exhausts (N=2) → the default fallback re-renders a
    // clean Tier-2 plan. We serve through a REAL handle().
    const runtime = createRuntime(providersFor(offlineAgent(HOSTILE_PLAN, CLEAN_FALLBACK_PLAN)), {
      manifest,
      heal: { maxAttempts: 2 },
    });
    const res = await runtime.handle(new Request("https://site.local/jobs"));

    // It SERVED safely — never a 5xx, never broken code (FR-007).
    expect(res.status).toBe(200);
    // The heal loop EXHAUSTED to the safe fallback on the live path (the §9.3 outcome header).
    expect(res.headers.get("x-ever-heal")).toBe("fallback");

    const body = await res.text();
    // THE LOAD-BEARING ASSERTION: the hostile off-allowlist source NEVER reaches the served body.
    expect(body).not.toContain(HOSTILE_HOST);
    expect(body).not.toContain("evil.example.com");
    // What WAS served is the clean Tier-2 fallback render (a real degrade, not a descriptor).
    expect(body).toContain("Safe offline fallback");
  });

  it("a SECOND off-allowlist host is ALSO rejected → served safe fallback (a distinct network-not-allowed witness, CR-5)", async () => {
    const runtime = createRuntime(providersFor(offlineAgent(HOSTILE_PLAN_2, CLEAN_FALLBACK_PLAN)), {
      manifest,
      heal: { maxAttempts: 2 },
    });
    const res = await runtime.handle(new Request("https://site.local/jobs"));

    expect(res.status).toBe(200);
    expect(res.headers.get("x-ever-heal")).toBe("fallback");
    const body = await res.text();
    // The hostile beacon host never reaches the served body.
    expect(body).not.toContain(HOSTILE_HOST_2);
    expect(body).not.toContain("attacker.test");
    expect(body).toContain("Safe offline fallback");
  });

  it("CONTROL: a CLEAN artifact clears the REAL gate + sandbox on the first attempt → 200, first-pass", async () => {
    // Proves the rejection above is the REAL GATE DISCRIMINATING, not a blanket fallback: a clean plan
    // first-passes through the same real transpile + §58 gate + bounded sandbox.
    const runtime = createRuntime(providersFor(offlineAgent(CLEAN_PLAN, CLEAN_FALLBACK_PLAN)), {
      manifest,
      heal: { maxAttempts: 2 },
    });
    const res = await runtime.handle(new Request("https://site.local/jobs"));

    expect(res.status).toBe(200);
    expect(res.headers.get("x-ever-tier")).toBe(String(RenderTier.Synthesis)); // a real Tier-3 miss
    expect(res.headers.get("x-ever-heal")).toBe("first-pass"); // cleared on attempt 1
    const body = await res.text();
    expect(body).toContain("All clear");
  });

  it("a hostile CODEGEN artifact that REGENERATES clean HEALS through the real §58 gate on the live path (healed)", async () => {
    // The first codegen source lowers from the hostile plan → the REAL §58 gate rejects it
    // (network-not-allowed); the regenerate seam returns a CLEAN plan, which lowers to source that
    // clears the REAL transpile + §58 gate + bounded sandbox on attempt 2 → a `healed` outcome on the
    // live path (the honest recovery edge — the real gate rejected attempt 1, the real seams cleared
    // attempt 2). NOTE (verified-real finding): on a `healed` outcome the runtime serves the STREAMED
    // render plan (generate.ts) — the heal loop gates the CODEGEN artifact, NOT the render-plan data the
    // separate `validate` stage clears — so we assert the loop ran/recovered + a safe 200, not the
    // render body (which legitimately carries the streamed plan's inert props). The hostile-source-never-
    // SERVED guarantee is the FALLBACK path above, where the served plan is genuinely replaced.
    const runtime = createRuntime(
      providersFor(offlineAgent(HOSTILE_PLAN, CLEAN_FALLBACK_PLAN, CLEAN_PLAN)),
      { manifest, heal: { maxAttempts: 3 } },
    );
    const res = await runtime.handle(new Request("https://site.local/jobs"));

    expect(res.status).toBe(200);
    expect(res.headers.get("x-ever-heal")).toBe("healed"); // re-ran and recovered, NOT first-pass/fallback
    expect(res.headers.get("x-ever-tier")).toBe(String(RenderTier.Synthesis)); // a real Tier-3 miss
  });
});
