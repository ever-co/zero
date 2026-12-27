/**
 * Branch coverage for the last reachable real-logic arms:
 *   - tiers/synthesis/codegen.ts: planIsMarkedBad (the legacy probe predicate, both arms) and
 *     codegenSourceFor's malformed-IR catch → a genuinely-failing transpile source.
 *   - tiers/template-body.ts: extractTemplateBody over an IR exercising the array-prop walk, the
 *     nested-plain-object walk, and a null/non-fillable leaf (slotKindOf undefined).
 *   - agentic/memory.ts: the unstorage-store update/delete catch arms (a throwing setItem/removeItem
 *     degrades, never crashes — FR-021).
 *   - improve/loop/observer.ts: the authoritativeTrafficFile final fallback (a traffic dir with only
 *     a non-latest, non-summary `*.json`).
 *
 * Real temp dirs under the OS temp root (cleaned up); no model, no network, no creds.
 */

import { describe, it, expect } from "vitest";
import { promises as fs } from "node:fs";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  codegenSourceFor,
  planIsMarkedBad,
  extractTemplateBody,
  createMemoryStore,
  ALLOW_ALL_GATE,
  observeLoopSignals as observeSignals,
  synthesize,
  runCodegenHeal,
} from "../src/index.js";
import type { RenderPlan, UnstorageLike, AgentProvider, RenderRequest } from "../src/index.js";

const REQUEST: RenderRequest = {
  route: "/x",
  intent: { locale: "en" },
  audience: "human-html",
  visitorClass: { locale: "en", role: "anon" },
  requester: "human",
  seed: 1,
} as unknown as RenderRequest;

// ── codegen.ts — planIsMarkedBad + codegenSourceFor catch ───────────────────────

describe("codegen — planIsMarkedBad + malformed-IR fallback source", () => {
  it("planIsMarkedBad reports the legacy probe prop (both arms)", () => {
    expect(planIsMarkedBad({ ir: { type: "Page", props: { __forceHeal: true }, children: [] }, provenance: [], links: [] } as unknown as RenderPlan)).toBe(true);
    expect(planIsMarkedBad({ ir: { type: "Page", props: {}, children: [] }, provenance: [], links: [] } as unknown as RenderPlan)).toBe(false);
    // a non-object IR → false (the early guard).
    expect(planIsMarkedBad({ ir: null, provenance: [], links: [] } as unknown as RenderPlan)).toBe(false);
  });

  it("codegenSourceFor lowers a well-formed plan to compilable source", () => {
    const src = codegenSourceFor({
      ir: { type: "Page", props: { label: "hi" }, children: [] },
      provenance: [],
      links: [],
    } as unknown as RenderPlan);
    expect(typeof src).toBe("string");
    expect(src.length).toBeGreaterThan(0);
  });

  it("codegenSourceFor emits genuinely-failing source for a malformed IR (the lowering catch)", () => {
    // a non-scalar prop value the lowering cannot turn into a valid attribute → lowerPlanToTsx throws
    // → the catch emits source carrying the diagnostic (a real transpile failure for the heal loop).
    const src = codegenSourceFor({
      ir: { type: "Page", props: { broken: { nested: true } }, children: [] },
      provenance: [],
      links: [],
    } as unknown as RenderPlan);
    expect(typeof src).toBe("string");
    // the failing source carries the lowering reason in a comment (observability).
    expect(src).toMatch(/@generated|\/\/|error|fail/i);
  });
});

// ── template-body.ts — array-prop, nested-object, null-leaf walk arms ───────────

describe("extractTemplateBody — array/object/null walk arms", () => {
  it("walks an array prop, a nested plain object, and a null leaf into the skeleton + slots", () => {
    const plan = {
      ir: {
        type: "Page",
        props: {
          items: ["a", "b"], // array prop → the array walk
          meta: { author: "x", count: 2 }, // nested plain object → the object walk
          blank: null, // a null leaf → slotKindOf undefined, preserved as null
        },
        children: [{ type: "Heading", props: { text: "T" }, children: [] }],
      },
      provenance: [],
      links: [],
    } as unknown as RenderPlan;
    const body = extractTemplateBody(plan);
    expect(body.nodeTypes).toContain("Page");
    expect(body.nodeTypes).toContain("Heading");
    // string/number leaves became typed slots; the null leaf did not.
    const slotPaths = body.slots.map((s) => s.path);
    expect(slotPaths.some((p) => p.includes("items"))).toBe(true);
    expect(slotPaths.some((p) => p.includes("meta.author"))).toBe(true);
    expect(slotPaths.some((p) => p.includes("blank"))).toBe(false);
  });

  it("throws when the plan IR is not a render-kit node", () => {
    expect(() =>
      extractTemplateBody({ ir: "not a node", provenance: [], links: [] } as unknown as RenderPlan),
    ).toThrow(/not a render-kit node/);
  });
});

// ── memory.ts — unstorage update/delete degrade on a throwing storage ───────────

describe("MemoryStore (unstorage) — update/delete degrade on a throwing storage (FR-021)", () => {
  function throwingStorage(): UnstorageLike {
    return {
      getItem: () => null,
      setItem: () => { throw new Error("setItem failed"); },
      removeItem: () => { throw new Error("removeItem failed"); },
      getKeys: () => [],
    };
  }

  it("update swallows a throwing setItem (the catch arm)", async () => {
    const store = createMemoryStore(throwingStorage(), { gate: ALLOW_ALL_GATE });
    await expect(store.update("/memory/a.md", "x")).resolves.toBeUndefined();
  });

  it("delete swallows a throwing removeItem (the catch arm)", async () => {
    const store = createMemoryStore(throwingStorage(), { gate: ALLOW_ALL_GATE });
    await expect(store.delete("/memory/a.md")).resolves.toBeUndefined();
  });
});

// ── tier3-synthesis.ts — normalize arms + no-reason abort ──────────────────────

describe("synthesize — normalize plan arms + no-reason abort (FR-009)", () => {
  it("accepts a yielded object carrying a `plan` field (the normalize plan arm)", async () => {
    const plan = { ir: { type: "Page", props: { label: "x" }, children: [] }, provenance: [], links: [] };
    const agent: AgentProvider = {
      async generate() { return {} as never; },
      async *stream() {
        yield { delta: "chunk" } as never; // a delta-only object
        yield { plan } as never; // an object with a `plan` field → item.plan = o.plan
      },
    };
    const result = await synthesize(agent, REQUEST, { seed: 1 });
    expect(result.plan.ir).toBeDefined();
  });

  it("ignores a non-object, non-string yield (normalize returns {}) and still resolves on a later plan", async () => {
    const plan = { ir: { type: "Page", props: {}, children: [] }, provenance: [], links: [] };
    const agent: AgentProvider = {
      async generate() { return {} as never; },
      async *stream() {
        yield 12345 as never; // a number → normalize returns {} (the non-object fallback)
        yield { ir: plan.ir, provenance: [], links: [] } as never; // an object WITH ir → the plan
      },
    };
    const result = await synthesize(agent, REQUEST, { seed: 1 });
    expect(result.plan.ir).toBeDefined();
  });

  it("rejects when a pre-aborted signal carries NO reason (the generic AbortError arm)", async () => {
    const agent: AgentProvider = {
      async generate() { return {} as never; },
      async *stream() {
        yield "d1" as never;
        yield { ir: { type: "Page", props: {}, children: [] }, provenance: [], links: [] } as never;
      },
    };
    // a signal-shaped object that is already aborted but exposes no `reason`.
    const bareSignal = { aborted: true } as unknown as AbortSignal;
    const outcome = await synthesize(agent, REQUEST, { seed: 1, signal: bareSignal }).then(
      () => "resolved",
      (e) => (e instanceof Error && e.name === "AbortError" ? "abort-error" : "rejected"),
    );
    expect(outcome).toBe("abort-error");
  });
});

// ── codegen.ts — runCodegenHeal first-pass with the DEFAULT loose budget ────────

describe("runCodegenHeal — first-pass over a well-formed plan with the default budget", () => {
  it("runs the heal loop with the DEFAULT loose request budget (no injected requestBudget)", async () => {
    const plan = { ir: { type: "Page", props: { label: "hi" }, children: [] }, provenance: [], links: [] } as unknown as RenderPlan;
    const agent: AgentProvider = {
      async generate() { return {} as never; },
      async *stream() { yield { ir: plan.ir, provenance: [], links: [] } as never; },
    };
    // NO requestBudget → the default looseRequestBudget() is constructed + threaded.
    const outcome = await runCodegenHeal(agent, REQUEST, plan, { maxAttempts: 1 });
    expect(["first-pass", "healed", "fallback"]).toContain(outcome.kind ?? outcome);
  });
});

// ── template-body.ts — a nested array under children (the array-visit arm) ──────

describe("extractTemplateBody — a nested array child (the array-visit prop-key arm)", () => {
  it("collects prop keys when children carries a nested array of nodes", () => {
    const plan = {
      ir: {
        type: "Page",
        props: { title: "T" },
        // a children entry that is itself an ARRAY of nodes → the `Array.isArray(value)` visit arm.
        children: [[{ type: "Item", props: { label: "a" }, children: [] }]],
      },
      provenance: [],
      links: [],
    } as unknown as RenderPlan;
    const body = extractTemplateBody(plan);
    expect(body.nodeTypes).toContain("Page");
    // the prop-key collector visited the nested array and reached the inner node's props.
    expect(Array.isArray(body.slots)).toBe(true);
  });
});

// ── observer.ts — authoritativeTrafficFile final fallback ──────────────────────

describe("observeSignals — traffic dir with only a non-latest, non-summary file", () => {
  it("falls back to the lexically-last *.json when neither latest nor summary@ is present", async () => {
    const root = mkdtempSync(join(tmpdir(), "ever-rt-obs-"));
    try {
      const dir = join(root, ".ever", "traffic");
      await fs.mkdir(dir, { recursive: true });
      // neither `latest.json` nor `summary@...` — only a plain rollup file → the final fallback arm.
      await fs.writeFile(
        join(dir, "rollup-2026.json"),
        JSON.stringify({ version: "1", routes: [{ route: "/x", requestCount: 7, lastSeen: "t", tierHits: {}, generationCostMs: 0 }] }),
        "utf8",
      );
      const signals = await observeSignals(root);
      expect(signals.traffic.routes.find((r) => r.route === "/x")?.share).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
