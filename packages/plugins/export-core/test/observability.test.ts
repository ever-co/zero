/**
 * @ever-zero/export-core — T037 observability.test.ts (TDD: written to FAIL first).
 *
 * Role: per-export + per-element + fidelity-summary observability is FIRST-CLASS, not silent. The
 * export-core reporter fires structured `Event`s through an `ObservabilityContribution`-shaped sink
 * ({name, emit}) — one `export` step event (which target), one `element` event per graded element
 * (its strategy/level), and one `fidelity` summary event (carried/downgraded/dropped counts). The
 * seam is ABSENT-SAFE (no sink → nothing fires, the export runs unchanged) and a THROWING sink never
 * fails the export (an observability sink is a side effect, never a gate — mirrors 037 observe.ts).
 *
 * FR/CON: FR-009, FR-010, FR-011, FR-012, plan "Observability", NFR-008.
 */

import { describe, expect, it } from "vitest";
import type { Event } from "@ever-zero/core";
import {
  buildAdapterFidelity,
  buildFidelityReport,
  emitExportObservability,
  exportReporter,
  type FidelityReport,
} from "../src/index.js";
import { EXPECTED_PROSE_ELEMENTS } from "./fixtures/targets/expected.js";

function sampleReport(): FidelityReport {
  const fidelity = buildAdapterFidelity("cursor", EXPECTED_PROSE_ELEMENTS);
  return buildFidelityReport({
    target: "cursor",
    label: "Cursor",
    fidelity,
    artifacts: ["cursor/AGENTS.md"],
  });
}

describe("observability — emitExportObservability", () => {
  it("emits an export step event naming the target", () => {
    const events: Event[] = [];
    emitExportObservability({ emit: (e) => events.push(e) }, sampleReport());
    const exportEvents = events.filter((e) => e["step"] === "export");
    expect(exportEvents).toHaveLength(1);
    expect(exportEvents[0]?.["target"]).toBe("cursor");
    expect(exportEvents[0]?.["ns"]).toBe("export");
  });

  it("emits one element event per graded element with its level", () => {
    const events: Event[] = [];
    emitExportObservability({ emit: (e) => events.push(e) }, sampleReport());
    const elementEvents = events.filter((e) => e["step"] === "element");
    expect(elementEvents).toHaveLength(10); // the ten AGENT_ELEMENTS
    const hooks = elementEvents.find((e) => e["element"] === "hooks");
    expect(hooks?.["level"]).toBe("absent");
    const instructions = elementEvents.find((e) => e["element"] === "instructions");
    expect(instructions?.["level"]).toBe("full");
  });

  it("emits a fidelity summary event with carried/downgraded/dropped counts", () => {
    const events: Event[] = [];
    emitExportObservability({ emit: (e) => events.push(e) }, sampleReport());
    const summary = events.find((e) => e["step"] === "fidelity");
    expect(summary).toBeDefined();
    expect(summary?.["target"]).toBe("cursor");
    expect(typeof summary?.["carried"]).toBe("number");
    expect(typeof summary?.["downgraded"]).toBe("number");
    expect(typeof summary?.["dropped"]).toBe("number");
    const total =
      (summary?.["carried"] as number) +
      (summary?.["downgraded"] as number) +
      (summary?.["dropped"] as number);
    expect(total).toBe(10);
  });

  it("is ABSENT-SAFE — no sink fires nothing and never throws", () => {
    expect(() => emitExportObservability(undefined, sampleReport())).not.toThrow();
  });

  it("a THROWING sink never fails the export (contained)", () => {
    const boom = {
      emit() {
        throw new Error("observability sink exploded");
      },
    };
    expect(() => emitExportObservability(boom, sampleReport())).not.toThrow();
  });

  it("accepts a bare (event) => void closure as the sink", () => {
    const events: Event[] = [];
    emitExportObservability((e) => events.push(e), sampleReport());
    expect(events.some((e) => e["step"] === "export")).toBe(true);
  });
});

describe("observability — exportReporter (an ObservabilityContribution {name,emit})", () => {
  it("builds a named {name, emit} contribution that records via a downstream sink", () => {
    const events: Event[] = [];
    const reporter = exportReporter("@ever-zero/export-core/test", (e) => events.push(e));
    expect(reporter.name).toBe("@ever-zero/export-core/test");
    expect(typeof reporter.emit).toBe("function");
    reporter.emit({ ns: "export", step: "export", target: "cursor", at: "t" });
    expect(events).toHaveLength(1);
    expect(events[0]?.["target"]).toBe("cursor");
  });

  it("a throwing downstream sink is contained by the reporter", () => {
    const reporter = exportReporter("x", () => {
      throw new Error("nope");
    });
    expect(() => reporter.emit({ ns: "export", step: "export", target: "t", at: "t" })).not.toThrow();
  });
});
