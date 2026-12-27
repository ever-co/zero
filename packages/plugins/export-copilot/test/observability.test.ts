/**
 * @ever-zero/export-copilot — T037 observability.test.ts (TDD: written to FAIL first).
 *
 * Role: the adapter wires per-export + per-element + fidelity-summary observability through the
 * export-core reporter ({name, emit}, ObservabilityPoint shape) — WHICH target + the per-element
 * strategy + the fidelity summary are first-class events, never silent. ABSENT-SAFE; a throwing sink
 * never fails the export (FR-011). The framework name appears only inside this package (integration).
 *
 * FR/CON: FR-009, FR-010, FR-011, FR-012, plan "Observability".
 */

import { describe, expect, it } from "vitest";
import type { Event } from "@ever-zero/core";
import { copilotObserve, reportCopilotFidelity } from "../src/adapter.js";

describe("export-copilot — observability", () => {
  it("copilotObserve builds a named {name, emit} contribution", () => {
    const events: Event[] = [];
    const reporter = copilotObserve((e) => events.push(e));
    expect(reporter.name).toBe("@ever-zero/export-copilot");
    reporter.emit({ ns: "export", step: "export", target: "copilot", at: "t" });
    expect(events).toHaveLength(1);
  });

  it("reportCopilotFidelity emits export + element + fidelity events for the target", () => {
    const events: Event[] = [];
    reportCopilotFidelity((e) => events.push(e));
    expect(events.some((e) => e["step"] === "export" && e["target"] === "copilot")).toBe(true);
    expect(events.filter((e) => e["step"] === "element")).toHaveLength(10);
    expect(events.some((e) => e["step"] === "fidelity")).toBe(true);
  });

  it("is absent-safe and contains a throwing sink", () => {
    expect(() => reportCopilotFidelity(undefined)).not.toThrow();
    expect(() =>
      reportCopilotFidelity({
        emit() {
          throw new Error("boom");
        },
      }),
    ).not.toThrow();
  });
});
