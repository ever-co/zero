/**
 * @ever-zero/e2e — the Ever Zero plugin wiring + OTel signal internals.
 *
 * Plugin: a FAKE Registrar records `.add(item)` per extension-point id; we assert the plugin
 * contributes the two `0` verbs on `CommandPoint` and one observability sink on `ObservabilityPoint`,
 * that `definePlugin` preserved the shape, and that the no-op `observe` hook + sink `emit` never throw
 * (FR-020 ABSENCE_DOES_NOT_BREAK_RENDER). No kernel, no real exporter.
 *
 * OTel internals: provenance attribute flattening (FR-019), cost-per-route descending grouping with
 * Table-7 bands (FR-023), and the replay-recipe failure on an empty trace (NFR-005).
 */

import { describe, expect, it, vi } from "vitest";

import {
  CommandPoint,
  ObservabilityPoint,
  type EverPlugin,
  type CommandContribution,
  type Event,
  type ExtensionPoint,
  type ObservabilityContribution,
  type Registrar,
} from "@ever-zero/plugin";

import { createE2ePlugin, e2ePlugin } from "../src/plugin.js";
import { provenanceAttributes, PROVENANCE_ATTR_PREFIX } from "../src/otel/provenance.js";
import { costPerRoute, costBand } from "../src/otel/signals.js";
import { createOtelObservability } from "../src/otel/contribution.js";
import type { GenerationTraceType } from "../src/otel/index.js";

// ── A fake Registrar that buckets `.add(item)` by the point's stable id ────────────────────────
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

describe("createE2ePlugin — definePlugin contributions", () => {
  it("registers the two `0` verbs on CommandPoint and one sink on ObservabilityPoint", () => {
    const plugin: EverPlugin = createE2ePlugin();
    expect(plugin.name).toBe("@ever-zero/e2e");
    expect(typeof plugin.register).toBe("function");

    const { reg, adds } = fakeRegistrar();
    plugin.register!(reg);

    const commands = (adds.get(CommandPoint.id) ?? []) as CommandContribution[];
    const sinks = (adds.get(ObservabilityPoint.id) ?? []) as ObservabilityContribution[];

    expect(commands.map((c) => c.name).sort()).toEqual(["e2e run", "eval"]);
    expect(sinks).toHaveLength(1);
    expect(sinks[0]!.name).toBe("ever-e2e-otel");

    // Declares NO `provides`: the harness CONSUMES seams, it does not win a ref.
    expect(plugin.provides ?? []).toEqual([]);
  });

  it("the observability sink emits fire-and-forget and NEVER throws (FR-020)", () => {
    const { reg, adds } = fakeRegistrar();
    createE2ePlugin().register!(reg);
    const sink = (adds.get(ObservabilityPoint.id) as ObservabilityContribution[])[0]!;

    const event = { type: "render.completed" } as unknown as Event;
    expect(() => sink.emit(event)).not.toThrow();
    // Returns void (a fire-and-forget side effect), not a promise the kernel would await.
    expect(sink.emit(event)).toBeUndefined();
  });

  it("the `observe` lifecycle hook forwards to the sink and never throws (FR-020)", () => {
    const plugin = createE2ePlugin();
    expect(typeof plugin.hooks?.observe).toBe("function");
    const event = { type: "agent.run" } as unknown as Event;
    expect(() => plugin.hooks!.observe!(event)).not.toThrow();
  });

  it(
    "the contributed `e2e run` verb now does the REAL argv→runner→render→exit wiring (creds-free)",
    async () => {
    const { reg, adds } = fakeRegistrar();
    createE2ePlugin().register!(reg);
    const commands = adds.get(CommandPoint.id) as CommandContribution[];
    const runCmd = commands.find((c) => c.name === "e2e run")!;

    // The plugin's `run` forwards argv to `runTrajectoryCommand` with the DEFAULT CommandIo (real
    // console + process.exit + the offline agent). Stub the two process side effects so this in-process
    // test survives, then assert the verb actually ran the pure runner to completion and exited with the
    // gate code (no live model — the creds-free offline agent grades the corpus). This replaces the old
    // no-op `TODO(M4)` assertion: the shell is realized, not a stub.
    const exitSpy = vi.spyOn(process, "exit").mockImplementation(((): never => undefined as never));
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await runCmd.run("--corpus");
      // The whole framework-owned corpus passed under alwaysPassEntry ⇒ exit 0 (the gate verdict).
      expect(exitSpy).toHaveBeenCalledWith(0);
      // It rendered a report (the corpus rollup), proving render ran — not a silent no-op.
      expect(logSpy.mock.calls.flat().join("\n")).toMatch(/e2e corpus:/);
    } finally {
      exitSpy.mockRestore();
      logSpy.mockRestore();
    }
    },
    // The offline agent grades the whole corpus in-process. Fast in isolation (~108ms) but the default
    // 5s test timeout is occasionally starved under the fully-parallel suite run (CPU contention with
    // the live/bake seams). Generous budget; additive only — no assertion is weakened.
    180_000,
  );

  it("the default exported plugin instance has no exporter ⇒ observability is a no-op", () => {
    expect(e2ePlugin.name).toBe("@ever-zero/e2e");
    const { reg, adds } = fakeRegistrar();
    e2ePlugin.register!(reg);
    const sink = (adds.get(ObservabilityPoint.id) as ObservabilityContribution[])[0]!;
    expect(() => sink.emit({} as unknown as Event)).not.toThrow();
  });
});

// ── OTel internal signals ──────────────────────────────────────────────────────────────────────

const provenance = {
  intent: { name: "jobs.detail", params: { slug: "staff-eng" } },
  groundingSnapshot: "snap-abc",
  dataVersion: "v001",
  modelVersion: "anthropic/claude-x",
  kitVersion: "v01",
  seed: "42",
  tier: 1 as const,
  cache: "hit-exact" as const,
};

function traceFor(route: string, costUsd: number): GenerationTraceType {
  return {
    traceId: `t-${route}-${costUsd}`,
    route,
    spans: [
      { name: "agent.generate", durationMs: 5, provenance, attributes: { "ever.route": route } },
    ],
    agent: {
      promptTokens: 100,
      outputTokens: 50,
      provider: "anthropic",
      model: "claude-x",
      fallbackHops: 0,
      costUsd,
    },
    totalMs: 20,
  };
}

describe("provenanceAttributes — flatten provenance onto every span (FR-019)", () => {
  it("namespaces every ever.* key and joins intent params", () => {
    const attrs = provenanceAttributes(provenance);
    expect(attrs[`${PROVENANCE_ATTR_PREFIX}intent`]).toBe("jobs.detail");
    expect(attrs[`${PROVENANCE_ATTR_PREFIX}intent.params`]).toBe("slug=staff-eng");
    expect(attrs[`${PROVENANCE_ATTR_PREFIX}data_version`]).toBe("v001");
    expect(attrs[`${PROVENANCE_ATTR_PREFIX}seed`]).toBe("42");
    expect(attrs[`${PROVENANCE_ATTR_PREFIX}tier`]).toBe(1);
    expect(attrs[`${PROVENANCE_ATTR_PREFIX}cache`]).toBe("hit-exact");
    // Every key clusters under the ever. prefix.
    expect(Object.keys(attrs).every((k) => k.startsWith(PROVENANCE_ATTR_PREFIX))).toBe(true);
  });
});

describe("costBand / costPerRoute — descending cost grouping (FR-023, Table-7)", () => {
  it("maps usd/1k into the §76.3 bands", () => {
    expect(costBand(0.01)).toBe("<$0.04");
    expect(costBand(0.5)).toBe("$0.04-1");
    expect(costBand(2)).toBe("$1-4");
    expect(costBand(9)).toBe(">=$4");
  });

  it("groups per route and sorts DESCENDING by cost (the operator's attention order)", () => {
    const traces = [
      traceFor("/cheap", 0.0005), // $0.50 / 1k
      traceFor("/pricey", 0.005), // $5 / 1k
      traceFor("/mid", 0.002), // $2 / 1k
    ];
    const grouped = costPerRoute(traces);
    expect(grouped.map((g) => g.route)).toEqual(["/pricey", "/mid", "/cheap"]);
    expect(grouped[0]!.band).toBe(">=$4");
    expect(grouped[1]!.band).toBe("$1-4");
    // Descending invariant holds pairwise.
    for (let i = 1; i < grouped.length; i++) {
      expect(grouped[i - 1]!.usdPer1k).toBeGreaterThanOrEqual(grouped[i]!.usdPer1k);
    }
  });

  it("averages cost across multiple requests on the same route", () => {
    const grouped = costPerRoute([traceFor("/r", 0.002), traceFor("/r", 0.004)]);
    expect(grouped).toHaveLength(1);
    // mean 0.003 usd/req → $3 / 1k.
    expect(grouped[0]!.usdPer1k).toBeCloseTo(3, 5);
  });
});

describe("replayRecipe — empty trace cannot replay (NFR-005)", () => {
  it("throws a non-replayable error when a trace has no spans", () => {
    const obs = createOtelObservability({ exporter: { export: vi.fn() } });
    const empty: GenerationTraceType = { ...traceFor("/x", 0.001), spans: [] };
    expect(() => obs.replayRecipe(empty)).toThrow(/no spans|replay/i);
  });

  it("record forwards each trace to the configured exporter exactly once", () => {
    const exporter = { export: vi.fn() };
    const obs = createOtelObservability({ exporter });
    const trace = traceFor("/careers/[slug]", 0.002);
    obs.record(trace);
    expect(exporter.export).toHaveBeenCalledTimes(1);
    expect(exporter.export).toHaveBeenCalledWith(trace);
  });
});
