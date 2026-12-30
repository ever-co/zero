/**
 * @ever-zero/e2e — tests for the ADDITIVE harness improvements (no behavior change for existing callers).
 *
 * Covers the new, opt-in seams + helpers layered onto the trajectory/sandbox/corpus/OTel surfaces:
 *   - budget: `failedDimensions` / `explainBudget` / `BUDGET_DIMENSIONS` table-derivation;
 *   - schemas: `overallPass` single pass rule, `WORKED_EXAMPLE_BUDGET`, tightened task validation;
 *   - corpus: the options-object form + custom `isPass` predicate + early threshold guard;
 *   - sandbox: `requireFixture`, the empty-fixture-name guard, custom temp prefix, `withSandbox` opts;
 *   - tasks: `listTaskFiles`, recursive load, error messages that name the offending file;
 *   - runner: `recordAgentRun` forwards `seed`/`signal` as GenOpts ONLY when pinned;
 *   - handoff: `alwaysFailEntry` + the verdict-narrowing of `makeHandoff`;
 *   - otel: `correlationIssues`, `COST_BANDS`, configurable injection floor, `recordedTraces`,
 *           `provenanceAttributes` prefix/separator options, defensive plugin `emit`.
 *
 * Everything here exercises NEW capability; the pre-existing suites already pin the defaults.
 */

import { existsSync } from "node:fs";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { AgentProvider, Delta, Output } from "@ever-zero/core";

import {
  evaluateBudget,
  budgetPass,
  failedDimensions,
  explainBudget,
  BUDGET_DIMENSIONS,
} from "../src/budget.js";
import {
  corpusPassRate,
  type CorpusGateOptions,
} from "../src/corpus.js";
import {
  TrajectoryTask,
  WORKED_EXAMPLE_BUDGET,
  overallPass,
  type TrajectoryActuals,
  type TrajectoryResult,
} from "../src/schemas.js";
import {
  openSandbox,
  withSandbox,
  fixtureName,
  DEFAULT_SANDBOX_PREFIX,
} from "../src/sandbox.js";
import { listTaskFiles, loadCorpus, loadTask, TASK_FILE_EXTENSIONS } from "../src/tasks.js";
import { recordAgentRun } from "../src/runner.js";
import { makeHandoff, alwaysFailEntry, alwaysPassEntry } from "../src/handoff.js";
import { correlationIssues, isCorrelated } from "../src/otel/spans.js";
import {
  costBand,
  COST_BANDS,
} from "../src/otel/signals.js";
import { detectAnomalies, DEFAULT_INJECTION_FLOOR } from "../src/otel/anomaly.js";
import { provenanceAttributes } from "../src/otel/provenance.js";
import { createOtelObservability } from "../src/otel/contribution.js";
import { createE2ePlugin, DEFAULT_OBSERVABILITY_SINK_NAME } from "../src/plugin.js";
import type {
  Event,
  ExtensionPoint,
  ObservabilityContribution,
  Registrar,
} from "@ever-zero/plugin";
import { ObservabilityPoint } from "@ever-zero/plugin";
import type { GenerationTraceType } from "../src/otel/index.js";

const ACME = "fixture://acme-careers";

const WITHIN: TrajectoryActuals = {
  toolCalls: 9,
  filesTouched: ["a", "b", "c"],
  turns: 4,
  errors: 0,
  wallMs: 12_000,
};

// ── budget helpers ───────────────────────────────────────────────────────────

describe("budget: failedDimensions / explainBudget (additive reporting)", () => {
  it("a within-budget run has no failed dimensions and an empty explanation", () => {
    const b = evaluateBudget(WITHIN, WORKED_EXAMPLE_BUDGET);
    expect(budgetPass(b)).toBe(true);
    expect(failedDimensions(b)).toEqual([]);
    expect(explainBudget(b)).toBe("");
  });

  it("lists EXACTLY the blown dimensions in canonical order, with a readable explanation", () => {
    const blown: TrajectoryActuals = {
      ...WITHIN,
      toolCalls: 13, // > 12
      filesTouched: ["a", "b", "c", "d", "e"], // 5 > 4
    };
    const b = evaluateBudget(blown, WORKED_EXAMPLE_BUDGET);
    expect(budgetPass(b)).toBe(false);
    expect(failedDimensions(b)).toEqual(["toolCalls", "filesTouched"]);
    expect(explainBudget(b)).toBe("budget exceeded: tool calls 13 > 12, files touched 5 > 4");
  });

  it("budgetPass(b) is equivalent to failedDimensions(b).length === 0 (the derived invariant)", () => {
    const blown: TrajectoryActuals = { ...WITHIN, wallMs: 999_999 };
    const b = evaluateBudget(blown, WORKED_EXAMPLE_BUDGET);
    expect(budgetPass(b)).toBe(failedDimensions(b).length === 0);
  });

  it("the dimension table enumerates exactly the four gated keys", () => {
    expect(BUDGET_DIMENSIONS.map((d) => d.key).sort()).toEqual(
      ["filesTouched", "toolCalls", "turns", "wallMs"],
    );
    // `filesTouched` reads the LIST LENGTH (the ceiling bounds the count, not the paths).
    const files = BUDGET_DIMENSIONS.find((d) => d.key === "filesTouched")!;
    expect(files.actualOf(WITHIN)).toBe(WITHIN.filesTouched.length);
  });
});

// ── schemas: overallPass + worked-example budget + tightened validation ───────

describe("schemas: overallPass + WORKED_EXAMPLE_BUDGET", () => {
  it("overallPass requires BOTH budget and render-eval (PASS_REQUIRES_BOTH)", () => {
    expect(overallPass({ budgetPass: true, renderEval: true })).toBe(true);
    expect(overallPass({ budgetPass: true, renderEval: false })).toBe(false);
    expect(overallPass({ budgetPass: false, renderEval: true })).toBe(false);
    expect(overallPass({ budgetPass: false, renderEval: false })).toBe(false);
  });

  it("WORKED_EXAMPLE_BUDGET matches the §76.1 add-contact-form ceilings and validates", () => {
    expect(WORKED_EXAMPLE_BUDGET).toEqual({
      toolCalls: 12,
      filesTouched: 4,
      turns: 6,
      wallMs: 90_000,
    });
  });

  it("tightened task validation: an empty id / prompt is rejected with a clear error", () => {
    expect(() =>
      TrajectoryTask.parse({
        id: "",
        prompt: "do a thing",
        sandboxFixture: ACME,
        budget: WORKED_EXAMPLE_BUDGET,
      }),
    ).toThrow();
    expect(() =>
      TrajectoryTask.parse({
        id: "ok",
        prompt: "",
        sandboxFixture: ACME,
        budget: WORKED_EXAMPLE_BUDGET,
      }),
    ).toThrow();
  });

  it("a non-fixture sandbox carries a message naming the fixture:// scheme", () => {
    const parsed = TrajectoryTask.safeParse({
      id: "ok",
      prompt: "do a thing",
      sandboxFixture: "https://github.com/acme/prod",
      budget: WORKED_EXAMPLE_BUDGET,
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) expect(parsed.error.message).toMatch(/fixture:\/\/|NFR-006/);
  });
});

// ── corpus: options object + custom predicate + threshold guard ───────────────

describe("corpus: options-object form + custom isPass predicate", () => {
  const mk = (budget: boolean, render: boolean): TrajectoryResult => ({
    task: "t",
    actuals: WITHIN,
    budgetPass: budget,
    renderEval: render,
    pass: budget && render,
  });

  it("the positional threshold form is preserved (backward compatible)", () => {
    const gate = corpusPassRate([mk(true, true), mk(true, true)], 0.9);
    expect(gate.rate).toBe(1);
    expect(gate.gatePass).toBe(true);
    expect(gate.threshold).toBe(0.9);
  });

  it("accepts an options object with threshold", () => {
    const opts: CorpusGateOptions = { threshold: 0.5 };
    const gate = corpusPassRate([mk(true, true), mk(false, false)], opts);
    expect(gate.rate).toBe(0.5);
    expect(gate.gatePass).toBe(true); // 0.5 >= 0.5
  });

  it("a custom isPass predicate gates on a stricter/looser definition than .pass", () => {
    // Two results: one budget-only pass (render failed), one full pass. Default `.pass` ⇒ 1/2 = 0.5.
    const results = [mk(true, false), mk(true, true)];
    expect(corpusPassRate(results, { threshold: 0 }).passed).toBe(1);
    // A budget-only predicate counts BOTH as passing ⇒ 2/2 = 1.0.
    const budgetOnly = corpusPassRate(results, {
      threshold: 0.9,
      isPass: (r) => r.budgetPass,
    });
    expect(budgetOnly.passed).toBe(2);
    expect(budgetOnly.rate).toBe(1);
    expect(budgetOnly.gatePass).toBe(true);
  });

  it("an out-of-range threshold throws a RangeError BEFORE computing a rate", () => {
    expect(() => corpusPassRate([mk(true, true)], { threshold: 1.5 })).toThrow(RangeError);
    expect(() => corpusPassRate([mk(true, true)], { threshold: -0.1 })).toThrow(/\[0, 1\]/);
  });

  it("still throws on an empty corpus (the gate is undefined for zero results)", () => {
    expect(() => corpusPassRate([])).toThrow(/at least one/);
  });
});

// ── sandbox: requireFixture, empty-name guard, prefix, withSandbox options ────

describe("sandbox: additive open options + guards", () => {
  const opened: { dispose(): Promise<void> }[] = [];
  afterEach(async () => {
    await Promise.all(opened.splice(0).map((s) => s.dispose().catch(() => {})));
  });

  it("fixtureName rejects an empty fixture name (fixture://)", () => {
    expect(() => fixtureName("fixture://")).toThrow(/names no fixture/);
    expect(() => fixtureName("fixture://   ")).toThrow(/names no fixture/);
  });

  it("requireFixture: a missing fixture throws instead of seeding an empty tree", async () => {
    await expect(
      openSandbox("fixture://does-not-exist", { requireFixture: true }),
    ).rejects.toThrow(/not found|requireFixture/);
  });

  it("without requireFixture a missing fixture still seeds an empty throwaway tree (default behavior)", async () => {
    const s = await openSandbox("fixture://does-not-exist");
    opened.push(s);
    expect(existsSync(s.cwd)).toBe(true); // empty tree exists
    // The fixture is one level below the generated sandbox, itself directly under the OS temp root.
    expect(resolve(s.cwd, "..", "..")).toBe(resolve(tmpdir()));
  });

  it("a custom prefix tags the temp root (still under the OS temp dir)", async () => {
    const s = await openSandbox(ACME, { prefix: "ever-e2e-custom-" });
    opened.push(s);
    expect(resolve(s.cwd, "..", "..")).toBe(resolve(tmpdir()));
    expect(s.cwd).toContain("ever-e2e-custom-");
    expect(DEFAULT_SANDBOX_PREFIX).toBe("ever-e2e-");
  });

  it("withSandbox forwards open options + disposes on success", async () => {
    let cwd = "";
    const out = await withSandbox(
      ACME,
      async (s) => {
        cwd = s.cwd;
        expect(s.cwd).toContain("ever-e2e-ws-"); // the custom prefix was forwarded
        return 42;
      },
      false,
      { prefix: "ever-e2e-ws-" },
    );
    expect(out).toBe(42);
    expect(existsSync(cwd)).toBe(false); // disposed
  });

  it("withSandbox disposes even when the callback throws, surfacing the callback error", async () => {
    let cwd = "";
    await expect(
      withSandbox(ACME, async (s) => {
        cwd = s.cwd;
        throw new Error("boom in callback");
      }),
    ).rejects.toThrow("boom in callback");
    expect(existsSync(cwd)).toBe(false); // still disposed
  });
});

// ── tasks: listTaskFiles, recursion, file-naming errors ──────────────────────

describe("tasks: enumeration + recursion + attributable errors", () => {
  it("listTaskFiles enumerates the corpus in a stable sorted order without parsing", async () => {
    const a = await listTaskFiles();
    const b = await listTaskFiles();
    expect(a).toEqual(b);
    expect([...a].sort()).toEqual(a);
    expect(a.length).toBeGreaterThanOrEqual(2);
    for (const f of a) {
      expect(TASK_FILE_EXTENSIONS.some((ext) => f.endsWith(ext))).toBe(true);
    }
  });

  it("recursive load picks up tasks nested in subdirectories; flat does not", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ever-e2e-recursive-"));
    try {
      const sub = join(dir, "render");
      await mkdir(sub, { recursive: true });
      const yaml = [
        "id: nested",
        "prompt: a nested task",
        'sandboxFixture: "fixture://acme-careers"',
        "budget: { toolCalls: 12, filesTouched: 4, turns: 6, wallMs: 90000 }",
      ].join("\n");
      await writeFile(join(sub, "nested.yaml"), yaml, "utf8");

      const flat = await loadCorpus(dir); // no recursion ⇒ misses the nested file
      expect(flat).toHaveLength(0);

      const deep = await loadCorpus(dir, { recursive: true });
      expect(deep.map((t) => t.id)).toContain("nested");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("a malformed task error NAMES the offending file and preserves the cause", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ever-e2e-named-"));
    try {
      const file = join(dir, "bad.yaml");
      await writeFile(file, "id: x\nprompt: y\nsandboxFixture: nope\n", "utf8");
      await expect(loadTask(file)).rejects.toThrow(file);
      const err = await loadTask(file).catch((e: unknown) => e as Error);
      expect((err as Error & { cause?: unknown }).cause).toBeDefined();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("an unreadable path yields a clear 'could not read' error naming the file", async () => {
    const missing = join(tmpdir(), "ever-e2e-nope", "absent.yaml");
    await expect(loadTask(missing)).rejects.toThrow(/could not read/);
  });
});

// ── runner: recordAgentRun forwards GenOpts only when pinned ──────────────────

const fakeOutput = { plan: { type: "Doc", props: {} } } as unknown as Output;
function fakeAgent(deltas: Delta[] = [{ kind: "final", output: fakeOutput }]): AgentProvider {
  return {
    generate: vi.fn(async () => fakeOutput),
    stream: vi.fn(function (): AsyncIterable<Delta> {
      return (async function* () {
        for (const d of deltas) yield d;
      })();
    }),
  };
}

describe("runner: recordAgentRun seed/signal passthrough (opt-in)", () => {
  it("with no options it calls stream(prompt) with a SINGLE arg (byte-identical to before)", async () => {
    const agent = fakeAgent();
    await recordAgentRun(agent, "do thing");
    expect(agent.stream).toHaveBeenCalledWith("do thing");
    // Exactly one positional arg — no trailing undefined.
    expect((agent.stream as ReturnType<typeof vi.fn>).mock.calls[0]).toHaveLength(1);
  });

  it("with a seed it forwards GenOpts { seed } as the second arg", async () => {
    const agent = fakeAgent();
    await recordAgentRun(agent, "do thing", { seed: 7 });
    const call = (agent.stream as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(call[0]).toBe("do thing");
    expect(call[1]).toMatchObject({ seed: 7 });
  });

  it("with a signal it forwards GenOpts { signal }", async () => {
    const agent = fakeAgent();
    const ac = new AbortController();
    await recordAgentRun(agent, "do thing", { signal: ac.signal });
    const call = (agent.stream as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(call[1].signal).toBe(ac.signal);
  });
});

// ── handoff: alwaysFailEntry + verdict narrowing ─────────────────────────────

describe("handoff: fail-closed entry + single-coupling narrowing", () => {
  const sandbox = { fixture: ACME, cwd: "/tmp/sbx", dispose: async () => {} };

  it("alwaysFailEntry is the fail-closed counterpart of alwaysPassEntry", async () => {
    expect(await alwaysPassEntry.evaluateSandbox({ cwd: "x", fixture: "y" })).toEqual({ pass: true });
    expect(await alwaysFailEntry.evaluateSandbox({ cwd: "x", fixture: "y" })).toEqual({
      pass: false,
    });
  });

  it("makeHandoff narrows the verdict to EXACTLY { pass } — no render field can leak (NFR-010)", async () => {
    const leaky = {
      async evaluateSandbox() {
        return { pass: true, secretInternals: "should not cross", score: 0.9 } as never;
      },
    };
    const handoff = makeHandoff(leaky);
    const verdict = await handoff(sandbox);
    expect(verdict).toEqual({ pass: true });
    expect(Object.keys(verdict)).toEqual(["pass"]);
  });
});

// ── otel: correlationIssues, COST_BANDS, injection floor, recordedTraces ──────

const provenance = {
  intent: { name: "jobs.detail", params: { slug: "staff-eng", a: "1" } },
  groundingSnapshot: "snap-abc",
  dataVersion: "v001",
  modelVersion: "anthropic/claude-x",
  kitVersion: "v01",
  seed: "42",
  tier: 3 as const,
  cache: "miss" as const,
};

function span(name: string, over: Partial<typeof provenance> = {}) {
  return {
    name,
    durationMs: 5,
    provenance: { ...provenance, ...over },
    attributes: { "ever.route": "/x" },
  };
}

function traceWith(spans: ReturnType<typeof span>[]): GenerationTraceType {
  return {
    traceId: "t-1",
    route: "/x",
    spans,
    agent: {
      promptTokens: 10,
      outputTokens: 5,
      provider: "anthropic",
      model: "claude-x",
      fallbackHops: 0,
      costUsd: 0.002,
    },
    totalMs: 20,
  };
}

describe("otel: correlationIssues mirrors isCorrelated with reasons", () => {
  it("a well-correlated trace has no issues", () => {
    const t = traceWith([span("route.resolve"), span("agent.generate")]);
    expect(correlationIssues(t)).toEqual([]);
    expect(isCorrelated(t)).toBe(true);
  });

  it("reports the missing agent.generate span", () => {
    const t = traceWith([span("route.resolve"), span("project.html")]);
    expect(correlationIssues(t)).toContain("missing the `agent.generate` structural span");
    expect(isCorrelated(t)).toBe(false);
  });

  it("reports a span whose triple drifts from span[0]", () => {
    const t = traceWith([span("agent.generate"), span("project.html", { seed: "99" })]);
    const issues = correlationIssues(t);
    expect(issues.some((i) => i.includes("seed differs"))).toBe(true);
    expect(isCorrelated(t)).toBe(false);
  });

  it("an empty-spans trace reports exactly the no-spans issue", () => {
    const t = traceWith([]);
    expect(correlationIssues(t)).toEqual(["trace has no spans"]);
  });
});

describe("otel: COST_BANDS is the source of truth for costBand", () => {
  it("maps boundary values to the §76.3 bands", () => {
    expect(costBand(0.039)).toBe("<$0.04");
    expect(costBand(0.04)).toBe("$0.04-1");
    expect(costBand(0.99)).toBe("$0.04-1");
    expect(costBand(1)).toBe("$1-4");
    expect(costBand(4)).toBe(">=$4");
    expect(costBand(100)).toBe(">=$4");
  });

  it("the table is ascending and terminates in an unbounded band", () => {
    for (let i = 1; i < COST_BANDS.length; i++) {
      expect(COST_BANDS[i]!.upTo).toBeGreaterThan(COST_BANDS[i - 1]!.upTo);
    }
    expect(COST_BANDS[COST_BANDS.length - 1]!.upTo).toBe(Infinity);
  });
});

describe("otel: configurable injection floor (default = any hit)", () => {
  const signals = {
    tierMix: { tier0_1: 1, tier2: 0, tier3: 0 },
    cacheHitRate: 1,
    perRouteFaithfulness: [],
    costPerRoute: [],
  };

  it("default floor (1) fires on a single hit (current behavior)", () => {
    expect(DEFAULT_INJECTION_FLOOR).toBe(1);
    const alerts = detectAnomalies(
      signals,
      { tier3Share: 0.1, tier3Delta: 0.1, faithfulnessFloor: 0.95, injectionHits: { "/x": 1 } },
      () => "2026-01-01T00:00:00.000Z",
    );
    expect(alerts.some((a) => a.kind === "injection-pattern-match")).toBe(true);
  });

  it("a higher floor suppresses single noisy hits but still fires at/above the floor", () => {
    const baseline = {
      tier3Share: 0.1,
      tier3Delta: 0.1,
      faithfulnessFloor: 0.95,
      injectionFloor: 3,
      injectionHits: { "/low": 2, "/high": 3 },
    };
    const alerts = detectAnomalies(signals, baseline, () => "t");
    const routes = alerts
      .filter((a) => a.kind === "injection-pattern-match")
      .map((a) => a.route);
    expect(routes).toContain("/high");
    expect(routes).not.toContain("/low");
  });

  it("a zero/negative floor is clamped to 1 (never alerts on no evidence)", () => {
    const alerts = detectAnomalies(
      signals,
      {
        tier3Share: 0.1,
        tier3Delta: 0.1,
        faithfulnessFloor: 0.95,
        injectionFloor: 0,
        injectionHits: { "/x": 0, "/y": 1 },
      },
      () => "t",
    );
    const routes = alerts
      .filter((a) => a.kind === "injection-pattern-match")
      .map((a) => a.route);
    expect(routes).toEqual(["/y"]); // /x has 0 hits ⇒ no alert even with floor 0
  });
});

describe("otel: recordedTraces snapshot + provenanceAttributes options", () => {
  it("recordedTraces returns a defensive copy; unconfigured is always empty", () => {
    const off = createOtelObservability();
    off.record(traceWith([span("agent.generate")]));
    expect(off.recordedTraces()).toEqual([]); // no-op when unconfigured

    const on = createOtelObservability({ exporter: { export() {} } });
    const t = traceWith([span("agent.generate")]);
    on.record(t);
    const snapshot = on.recordedTraces();
    expect(snapshot).toHaveLength(1);
    // Mutating the snapshot does not affect the internal accumulation.
    (snapshot as GenerationTraceType[]).pop();
    expect(on.recordedTraces()).toHaveLength(1);
  });

  it("provenanceAttributes default output is unchanged; options retarget prefix/separator", () => {
    const def = provenanceAttributes(provenance);
    expect(def["ever.intent"]).toBe("jobs.detail");
    expect(def["ever.intent.params"]).toBe("slug=staff-eng,a=1"); // default comma join

    const custom = provenanceAttributes(provenance, { prefix: "x.", paramSeparator: ";" });
    expect(custom["x.intent"]).toBe("jobs.detail");
    expect(custom["x.intent.params"]).toBe("slug=staff-eng;a=1");
    expect(Object.keys(custom).every((k) => k.startsWith("x."))).toBe(true);
  });
});

// ── plugin: configurable sink name + defensive emit ──────────────────────────

function fakeRegistrar() {
  const adds = new Map<string, unknown[]>();
  const reg: Registrar = {
    get<T>(point: ExtensionPoint<T>) {
      return {
        add(item: T) {
          const list = adds.get(point.id) ?? [];
          list.push(item);
          adds.set(point.id, list);
        },
      };
    },
  };
  return { reg, adds };
}

describe("plugin: configurable sink name (defaults to the historical name)", () => {
  it("defaults to ever-e2e-otel", () => {
    const { reg, adds } = fakeRegistrar();
    createE2ePlugin().register!(reg);
    const sink = (adds.get(ObservabilityPoint.id) as ObservabilityContribution[])[0]!;
    expect(sink.name).toBe(DEFAULT_OBSERVABILITY_SINK_NAME);
    expect(DEFAULT_OBSERVABILITY_SINK_NAME).toBe("ever-e2e-otel");
  });

  it("honors a custom sink name + the emit hook never throws (FR-020)", () => {
    const { reg, adds } = fakeRegistrar();
    createE2ePlugin({ sinkName: "my-sink" }).register!(reg);
    const sink = (adds.get(ObservabilityPoint.id) as ObservabilityContribution[])[0]!;
    expect(sink.name).toBe("my-sink");
    expect(() => sink.emit({ type: "x" } as unknown as Event)).not.toThrow();
  });
});
