/**
 * @ever-zero/export-claude-code — T037 observability.test.ts (TDD: written to FAIL first).
 *
 * Role: the adapter wires per-export + per-element + fidelity-summary observability through the
 * export-core reporter ({name, emit}, ObservabilityPoint shape). It exposes a named reporter factory
 * and a per-run fidelity emitter so WHICH target + the per-element strategy + the fidelity summary are
 * first-class events. The seam is absent-safe and a throwing sink never fails the export (FR-011).
 *
 * FR/CON: FR-009, FR-010, FR-011, FR-012, plan "Observability".
 */

import { describe, expect, it } from "vitest";
import type { Event } from "@ever-zero/core";
import { claudeCodeObserve, reportClaudeCodeFidelity } from "../src/adapter.js";

describe("export-claude-code — observability", () => {
  it("claudeCodeObserve builds a named {name, emit} contribution", () => {
    const events: Event[] = [];
    const reporter = claudeCodeObserve((e) => events.push(e));
    expect(reporter.name).toBe("@ever-zero/export-claude-code");
    reporter.emit({ ns: "export", step: "export", target: "claude-code", at: "t" });
    expect(events).toHaveLength(1);
  });

  it("reportClaudeCodeFidelity emits export + element + fidelity events for the target", () => {
    const events: Event[] = [];
    reportClaudeCodeFidelity((e) => events.push(e));
    expect(events.some((e) => e["step"] === "export" && e["target"] === "claude-code")).toBe(true);
    expect(events.filter((e) => e["step"] === "element")).toHaveLength(10);
    expect(events.some((e) => e["step"] === "fidelity")).toBe(true);
  });

  it("is absent-safe and contains a throwing sink", () => {
    expect(() => reportClaudeCodeFidelity(undefined)).not.toThrow();
    expect(() =>
      reportClaudeCodeFidelity({
        emit() {
          throw new Error("boom");
        },
      }),
    ).not.toThrow();
  });
});
