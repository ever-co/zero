/**
 * Tier-2 END-TO-END (re-audit gap #2 / A1): a request is actually SERVED by Tier-2 template-fill
 * through `createRuntime().handle()`, not just unit-tested in isolation.
 *
 * The Tier-2 template-fill PATH (generate.ts ~:170-181) is real but, before this suite, only the
 * leaf helpers (`selectTier`, `distill`/`distillWithGrammar`, `templateFill`) were unit-tested — no
 * test drove the full pipeline to PROVE the tier-router selects TemplateFill and the conductor
 * serves it. This e2e closes that hole by exercising the REAL machinery end-to-end:
 *
 *   1. SEED a distilled template by running the genuine 1→2 distill PROMOTION through the live hook
 *      bus: prime the same intent SHAPE until recurring Tier-1 (cached-gen) serves cross the distill
 *      threshold; the PromotionEngine emits CachedGen→TemplateFill and `runtime` distills + registers
 *      a real template (body + kit-bounded grammar) into its INTERNAL registry — exactly the §8 loop.
 *   2. Drive `handle()` for a SIBLING of the same shape (a different filter VALUE ⇒ a fresh cache
 *      MISS, same intent shape) so the selector finds the fitting template and routes to Tier-2.
 *   3. ASSERT the served Response carries `x-ever-tier === TemplateFill` and the FILLED plan was
 *      projected to the audience surface — i.e. a request was genuinely SERVED by Tier-2.
 *
 * Definitive (not just a header): a capturing offline AgentProvider records the `providerOptions`
 * the fill bound, so the suite proves the Tier-2 handler ran with the distilled BODY + the
 * constrained-decode GRAMMAR (Constitution P3) — the small-model fill was bounded to the kit.
 *
 * Creds-free: the only "model" is the offline fake AgentProvider; the grammar is derived from the
 * kit schema + body (no model call). No network, no host, no live credential.
 */

import { describe, it, expect, vi } from "vitest";
import { createRuntime, RenderTier, intentShape } from "../src/index.js";
import type {
  RouteManifest,
  AgentProvider,
  RenderPlan,
  RenderRequest,
  TemplateBody,
  DecodeGrammar,
} from "../src/index.js";
import { makeProviders, makeFakeGrounding } from "./fakes.js";

const manifest: RouteManifest = {
  version: "1",
  routes: [{ pattern: "/jobs", parameterized: false }],
};

/** A realistic recurring job-listing plan: a Page → Heading + List of two job Cards (real structure
 *  so the distilled BODY carries a non-trivial skeleton + typed slots and the grammar has vocabulary). */
function jobsPlan(label: string): RenderPlan {
  return {
    ir: {
      // `label` is what the fake RenderEngine projects into the body (so the FILLED plan is
      // observable in the served bytes); `title`/`count` are extra fact props that become typed slots.
      type: "Page",
      props: { label, title: label, count: 2 },
      children: [
        { type: "Heading", props: { text: "Open roles", level: 1 }, children: [] },
        {
          type: "List",
          props: { ordered: false },
          children: [
            { type: "Card", props: { label: "Senior Rust Engineer", remote: true }, children: [] },
            { type: "Card", props: { label: "Robotics PM", remote: false }, children: [] },
          ],
        },
      ],
    },
    provenance: [{ uri: "datarepo:jobs/robotics.md", kind: "collection" }],
    links: [],
  };
}

/**
 * An offline AgentProvider that records the `providerOptions` it is called with on each `stream`
 * invocation (Tier-3 synthesis passes none; the Tier-2 fill passes the template binding + body +
 * grammar). Yields a canned structured plan — NO model, NO network. `onCall` counts invocations so
 * the cache-before-model invariant stays assertable.
 */
function makeCapturingAgent(opts: {
  plan: RenderPlan;
  onCall?: () => void;
  captured: Array<Record<string, unknown> | undefined>;
}): AgentProvider {
  return {
    async generate() {
      opts.onCall?.();
      return opts.plan as unknown as never;
    },
    async *stream(_req: RenderRequest, callOpts?: { providerOptions?: Record<string, unknown> }) {
      opts.onCall?.();
      opts.captured.push(callOpts?.providerOptions);
      // Terminal item: an object carrying `ir` IS the RenderPlan (synthesize/coercePlan normalize it).
      yield opts.plan as unknown as never;
    },
  };
}

/** Let the persist-stage fire-and-forget hooks (request:served → promotion → async distill) settle. */
async function flushAsync(): Promise<void> {
  // The 1→2 distill runs through `void distillWithGrammar(...).catch(...)` off the hot path, so a few
  // macrotask turns are needed for the async schema-probe (deriveGrammar) to register the template.
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
}

describe("Tier-2 e2e: a request is SERVED by TemplateFill via createRuntime().handle()", () => {
  it("the real 1→2 distill promotion seeds a template, then a sibling miss is served at Tier-2", async () => {
    const onCall = vi.fn();
    const captured: Array<Record<string, unknown> | undefined> = [];
    const providers = makeProviders({
      agent: makeCapturingAgent({ plan: jobsPlan("Robotics jobs"), onCall, captured }),
      // Fresh grounding each call is deterministic; the shape is what drives distillation.
      grounding: makeFakeGrounding(),
    });

    // A LOW distill threshold so a handful of recurring Tier-1 serves crosses the 1→2 promotion.
    const runtime = createRuntime(providers, {
      manifest,
      promotion: { distillThreshold: 3 },
    });

    // Observe the promotion the live loop emits so the test proves the REAL 1→2 transition fired.
    const promotions: Array<{ fromTier: RenderTier; toTier: RenderTier }> = [];
    runtime.hooks.hook("promotion:emitted", (p) => {
      promotions.push({ fromTier: p.fromTier, toTier: p.toTier });
    });

    // --- 1 · Prime the SAME intent shape (/jobs?team=robotics): first is a Tier-3 miss; every
    //         subsequent identical request is a Tier-1 (cached-gen) L1 HIT. Recurring Tier-1 serves
    //         feed the distill tracker; crossing the threshold distills a template for shape
    //         /jobs::{team} into the runtime's INTERNAL registry (no test reach-in). ---
    const primeUrl = "https://site.local/jobs?team=robotics";
    const first = await runtime.handle(new Request(primeUrl));
    expect(first.headers.get("x-ever-tier")).toBe(String(RenderTier.Synthesis)); // cold miss → Tier-3
    expect(first.headers.get("x-ever-cache")).toBe("miss");
    await first.text(); // drain so persist's cache-fill completes (the 3→1 promotion)

    // Recurring identical requests are Tier-1 hits — these are what the distill loop counts.
    for (let i = 0; i < 5; i++) {
      const hit = await runtime.handle(new Request(primeUrl));
      expect(hit.headers.get("x-ever-cache")).toBe("l1");
      expect(hit.headers.get("x-ever-tier")).toBe(String(RenderTier.CachedGen));
      await hit.text();
      await flushAsync(); // let the per-request promotion/distill settle between serves
    }
    await flushAsync();

    // The genuine 1→2 promotion fired on the live bus (CachedGen → TemplateFill).
    expect(promotions).toContainEqual({
      fromTier: RenderTier.CachedGen,
      toTier: RenderTier.TemplateFill,
    });

    const callsBeforeTier2 = onCall.mock.calls.length;
    captured.length = 0; // discard the Tier-3 synthesis providerOptions; capture the fill's next.

    // --- 2 · A SIBLING of the same shape — a DIFFERENT filter VALUE ⇒ a fresh cache MISS but the
    //         SAME intent shape (/jobs::{team}). The selector now finds the distilled template and
    //         routes the miss to Tier-2 (the cheapest viable tier, §55 step 4). ---
    const siblingUrl = "https://site.local/jobs?team=design";
    const served = await runtime.handle(new Request(siblingUrl));

    // --- 3 · The request was genuinely SERVED by Tier-2 (the header the conductor emits). ---
    expect(served.status).toBe(200);
    expect(served.headers.get("x-ever-cache")).toBe("miss"); // a fresh shape-sibling miss
    expect(served.headers.get("x-ever-tier")).toBe(String(RenderTier.TemplateFill));

    // It was a MODEL call (a miss, not a hit) — Tier-2 still fills via the AgentProvider.
    expect(onCall.mock.calls.length).toBe(callsBeforeTier2 + 1);

    // The FILLED plan was projected to the human-HTML audience surface (the served body is real output).
    const body = await served.text();
    expect(body).toContain("audience=human-html");
    expect(body).toContain("label=Robotics jobs");

    // Definitive: the Tier-2 fill BOUND the distilled template — the offline agent RECEIVED the
    // template id + the extracted BODY + the kit-bounded constrained-decode GRAMMAR (P3). Tier-3
    // synthesis passes NO providerOptions, so this proves the TemplateFill handler ran, not synthesis.
    const fillOpts = captured.find((o) => o && "templateId" in o);
    expect(fillOpts).toBeDefined();
    expect(fillOpts!.intentShape).toBe(intentShape("/jobs", ["team"]));
    const boundBody = fillOpts!.templateBody as TemplateBody | undefined;
    expect(boundBody).toBeDefined();
    expect(boundBody!.nodeTypes).toEqual(["Card", "Heading", "List", "Page"]); // sorted vocabulary
    expect(boundBody!.slots.length).toBeGreaterThan(0);
    const boundGrammar = fillOpts!.grammar as DecodeGrammar | undefined;
    expect(boundGrammar).toBeDefined();
    expect(boundGrammar!.schemaBounded).toBe(true); // the grammar really probed the default kit schema
    expect(boundGrammar!.allowedNodeTypes).toEqual(boundBody!.nodeTypes);
  });

  it("the served Tier-2 result is itself cached → its 2→0-eligible sibling is a Tier-1 hit (no model)", async () => {
    // Proves the Tier-2 serve closes the loop: once filled, the plan is persisted, so the SAME
    // sibling intent (same cache key) is a cache hit on the next request — no AgentProvider call.
    const onCall = vi.fn();
    const captured: Array<Record<string, unknown> | undefined> = [];
    const providers = makeProviders({
      agent: makeCapturingAgent({ plan: jobsPlan("Design jobs"), onCall, captured }),
    });
    const runtime = createRuntime(providers, { manifest, promotion: { distillThreshold: 3 } });

    const primeUrl = "https://site.local/jobs?team=robotics";
    await (await runtime.handle(new Request(primeUrl))).text();
    for (let i = 0; i < 5; i++) {
      await (await runtime.handle(new Request(primeUrl))).text();
      await flushAsync();
    }
    await flushAsync();

    const siblingUrl = "https://site.local/jobs?team=design";
    const tier2 = await runtime.handle(new Request(siblingUrl));
    expect(tier2.headers.get("x-ever-tier")).toBe(String(RenderTier.TemplateFill));
    await tier2.text(); // drain so the Tier-2 fill is persisted into the cache

    const callsAfterFill = onCall.mock.calls.length;

    // The same sibling key is now an L1 hit served WITHOUT the agent (cache-before-model, P4).
    const again = await runtime.handle(new Request(siblingUrl));
    expect(again.headers.get("x-ever-cache")).toBe("l1");
    expect(again.headers.get("x-ever-tier")).toBe(String(RenderTier.CachedGen));
    expect(onCall.mock.calls.length).toBe(callsAfterFill); // no model call on the hit
  });
});
