/**
 * 050 FR-028 — the runtime lists HOW an answer was degraded in `x-ever-degraded`, so a log producer
 * can stamp `LogEntry.degradation` (via `logDegradationFromHeaders`) and a logs column can show it.
 *
 * Proves, through the REAL pipeline (creds-free in-process fakes): a clean render carries NO header
 * (byte-identical to before); the building skeleton lists `skeleton`; a Tier-3 heal fallback lists
 * `heal-fallback` AND a later CACHE HIT of the same degraded plan still lists it (the kinds ride the
 * cached plan); a plan from an agent whose Output carries the offline marker lists `offline-agent`;
 * the structural trace carries the same kinds as `ever.degraded`. Plus the pure `degradationKinds`.
 */

import { describe, it, expect } from "vitest";
import { DEGRADED_HEADER, logDegradationFromHeaders } from "@ever-zero/core";
import { createRuntime, degradationKinds } from "../src/index.js";
import type {
  AgentProvider,
  RenderPlan,
  RequestBudgetHandle,
  RouteManifest,
  StructuralGenerationTrace,
} from "../src/index.js";
import type { PipelineContext } from "../src/pipeline/context.js";
import { makeProviders, makeFakeAgent, planFor } from "./fakes.js";

const manifest: RouteManifest = {
  version: "1",
  routes: [{ pattern: "/jobs", parameterized: false }],
};

/** A plan the REAL codegen lowering cannot compile (mirrors pipeline-wiring's badCodegenPlan). */
function badCodegenPlan(): RenderPlan {
  return {
    ir: { type: "Page", props: { label: "needs-heal", broken: { nested: true } }, children: [] },
    provenance: [{ uri: "datarepo:facts/fact-1.md", kind: "collection" }],
    links: [],
  };
}

/**
 * An agent whose terminal item carries a runtime plan (`plan`) AND an Output with the offline marker
 * (`output.meta.offline`). The runtime takes a plan only from `ir` / `plan`; it does not unwrap a bare
 * core `final(output)` item (whose `output.plan` is IR), so this proves the marker seam, not that a
 * shipped offline floor's raw stream renders here (no production host in this repo runs the runtime).
 */
function offlineAgent(plan: RenderPlan): AgentProvider {
  const output = { kind: "final", plan, output: { plan, meta: { offline: true, notice: "DEV/OFFLINE" } } };
  return {
    async generate() {
      return output as unknown as never;
    },
    async *stream() {
      yield "<main>" as unknown as never;
      yield output as unknown as never;
    },
  };
}

const tight: RequestBudgetHandle = { wouldExceed: () => true, remainingMs: () => 0, remainingCost: () => 0 };

describe("x-ever-degraded on served responses (050 FR-028)", () => {
  it("a clean render carries no degradation header", async () => {
    const runtime = createRuntime(makeProviders({ agent: makeFakeAgent({ plan: planFor("jobs") }) }), { manifest });
    const res = await runtime.handle(new Request("https://site.local/jobs"));
    expect(res.status).toBe(200);
    expect(res.headers.get(DEGRADED_HEADER)).toBeNull();
    expect(logDegradationFromHeaders(res.headers)).toBeUndefined();
  });

  it("the building skeleton lists `skeleton`", async () => {
    const runtime = createRuntime(makeProviders({ agent: makeFakeAgent({ plan: planFor("jobs") }) }), {
      manifest,
      buildState: () => "building",
    });
    const res = await runtime.handle(new Request("https://site.local/jobs"));
    expect(res.headers.get(DEGRADED_HEADER)).toBe("skeleton");
    expect(logDegradationFromHeaders(res.headers)).toEqual([{ kind: "skeleton" }]);
  });

  it("a Tier-3 heal fallback lists `heal-fallback`, and a later CACHE HIT of that plan still does", async () => {
    const runtime = createRuntime(makeProviders({ agent: makeFakeAgent({ plan: badCodegenPlan() }) }), {
      manifest,
      heal: { requestBudget: tight },
    });
    const miss = await runtime.handle(new Request("https://site.local/jobs"));
    expect(miss.status).toBe(200);
    expect(miss.headers.get("x-ever-heal")).toBe("fallback");
    expect(miss.headers.get(DEGRADED_HEADER)?.split(",")).toContain("heal-fallback");
    await miss.text();

    const hit = await runtime.handle(new Request("https://site.local/jobs"));
    expect(hit.headers.get("x-ever-cache")).not.toBe("miss");
    expect(hit.headers.get("x-ever-heal")).toBeNull(); // no generation ran on the hit …
    expect(hit.headers.get(DEGRADED_HEADER)?.split(",")).toContain("heal-fallback"); // … but the kinds survive
  });

  it("an agent Output carrying the offline marker lists `offline-agent`", async () => {
    const runtime = createRuntime(makeProviders({ agent: offlineAgent(planFor("jobs")) }), { manifest });
    const res = await runtime.handle(new Request("https://site.local/jobs"));
    expect(res.status).toBe(200);
    expect(res.headers.get(DEGRADED_HEADER)?.split(",")).toContain("offline-agent");
  });

  it("the structural trace carries the same kinds as `ever.degraded` (the logs exporter's source)", async () => {
    const traces: StructuralGenerationTrace[] = [];
    const runtime = createRuntime(makeProviders({ agent: offlineAgent(planFor("jobs")) }), {
      manifest,
      onGenerationTrace: (t) => traces.push(t),
    });
    await runtime.handle(new Request("https://site.local/jobs"));
    expect(traces).toHaveLength(1);
    for (const span of traces[0]!.spans) expect(span.attributes["ever.degraded"]).toBe("offline-agent");

    const clean: StructuralGenerationTrace[] = [];
    const cleanRuntime = createRuntime(makeProviders({ agent: makeFakeAgent({ plan: planFor("jobs") }) }), {
      manifest,
      onGenerationTrace: (t) => clean.push(t),
    });
    await cleanRuntime.handle(new Request("https://site.local/jobs"));
    expect(clean[0]!.spans.every((s) => !("ever.degraded" in s.attributes))).toBe(true);
  });
});

describe("degradationKinds (pure)", () => {
  const ctx = (over: Partial<PipelineContext>): PipelineContext => over as PipelineContext;

  it("maps the validate outcome: safe template and stripped claims", () => {
    expect(
      degradationKinds(
        ctx({ validation: { ok: true, schemaValid: false, faithful: true, action: "fallback-template" } }),
      ),
    ).toEqual(["safe-template"]);
    expect(
      degradationKinds(
        ctx({
          validation: { ok: true, schemaValid: true, faithful: false, action: "repaired", strippedClaims: ["c1"] },
        }),
      ),
    ).toEqual(["claims-stripped"]);
  });

  it("keeps kinds accumulated on the context and carried by a CACHED plan, de-duplicated", () => {
    const plan = { ...planFor("jobs"), degradation: ["heal-fallback", "offline-agent"] };
    expect(degradationKinds(ctx({ degradation: ["offline-agent"], plan, hit: {} as never }))).toEqual(["offline-agent", "heal-fallback"]);
  });

  it("never trusts a fresh plan's own `degradation`, and ignores malformed values without throwing", () => {
    const fresh = { ...planFor("jobs"), degradation: ["safe-template"] };
    expect(degradationKinds(ctx({ plan: fresh }))).toEqual([]);
    const junk = { ...planFor("jobs"), degradation: 5 as never };
    expect(degradationKinds(ctx({ plan: junk, hit: {} as never }))).toEqual([]);
    const mixed = { ...planFor("jobs"), degradation: ["ok-kind", "Bad Kind", "a b"] as never };
    expect(degradationKinds(ctx({ plan: mixed, hit: {} as never }))).toEqual(["ok-kind"]);
  });

  it("is empty for a clean serve", () => {
    expect(
      degradationKinds(ctx({ validation: { ok: true, schemaValid: true, faithful: true, action: "serve" } })),
    ).toEqual([]);
  });
});
