/**
 * T041 — the decision record as PURE data on `LayoutDecision`/`LayoutBindingEvent`
 * (036-agent-layout-recognition; native, generic phrasing — no product names).
 * @ever-zero/core · packages/core/test/layout/decision-record.test.ts
 *
 * The precedence/merge decision is a PURE data structure produced in @ever-zero/core: `decideConcept`
 * returns a `LayoutDecision` (chosen tier + winning locations + every candidate considered +
 * optional warning) and `bindingEvent` projects a binding into the `ever.layout.binding` event
 * shape. The ACTUAL `obs.emit` on the existing `ObservabilityPoint` happens at the KERNEL layer
 * (U5) — core only type-imports @ever-zero/plugin and cannot runtime-import the point. This unit owns
 * only the pure record.
 *
 * PURE / offline / deterministic: in-memory fixtures only, no fs (Principle 8).
 */

import { describe, it, expect } from "vitest";
import {
  decideConcept,
  bindingEvent,
  applyPrecedence,
} from "../../src/onramp/layout/precedence.js";
import type { Location } from "../../src/onramp/layout/index.js";

const ROOT = "/repo";
const dotever: Location = { convention: "ever", path: ".ever/instructions.md", source: "detected" };
const root: Location = { convention: "repo-root", path: "SOUL.md", source: "detected" };
const override: Location = { convention: "repo-root", path: "SOUL.md", source: "override" };

describe("T041 · decideConcept produces a structured LayoutDecision", () => {
  it("records chosen tier + winning locations + every considered candidate", () => {
    const decision = decideConcept("instructions", ROOT, [dotever, root]);
    expect(decision.concept).toBe("instructions");
    expect(decision.chosen).toBe("dotever");
    expect(decision.locations.map((l) => l.path)).toEqual([".ever/instructions.md"]);
    expect(decision.considered.map((l) => l.path).sort()).toEqual(
      [".ever/instructions.md", "SOUL.md"].sort(),
    );
    expect(decision.warning).toBeUndefined();
  });

  it("an override yields chosen === 'override'", () => {
    const decision = decideConcept("instructions", ROOT, [override, dotever, root]);
    expect(decision.chosen).toBe("override");
    expect(decision.locations[0]?.path).toBe("SOUL.md");
  });

  it("a single repo-root convention yields chosen === 'repo-root'", () => {
    const decision = decideConcept("instructions", ROOT, [root]);
    expect(decision.chosen).toBe("repo-root");
  });

  it("a greenfield concept with a .ever/ default yields chosen === 'default-empty'", () => {
    const decision = decideConcept("memory", ROOT, []);
    expect(decision.chosen).toBe("default-empty");
    expect(decision.locations[0]?.path).toBe(".ever/memory/");
  });

  it("is deterministic regardless of candidate input order", () => {
    const a = decideConcept("instructions", ROOT, [root, dotever]);
    const b = decideConcept("instructions", ROOT, [dotever, root]);
    expect(a).toEqual(b);
  });
});

describe("T041 · bindingEvent projects a binding into the existing observability event shape", () => {
  it("maps the chosen binding onto ever.layout.binding (alternatives = non-chosen candidates)", () => {
    const binding = applyPrecedence("instructions", ROOT, [dotever, root]);
    const event = bindingEvent(binding!, [dotever, root]);
    expect(event.name).toBe("ever.layout.binding");
    expect(event.concept).toBe("instructions");
    expect(event.convention).toBe("ever");
    expect(event.path).toBe(".ever/instructions.md");
    expect(event.source).toBe("dotever");
    expect(event.alternatives).toEqual(["SOUL.md"]);
    expect(event.overridden).toBe(false);
  });

  it("overridden === true when the binding came from an ever.yml override (source 'config')", () => {
    const binding = applyPrecedence("instructions", ROOT, [override, dotever]);
    const event = bindingEvent(binding!, [override, dotever]);
    expect(event.source).toBe("config");
    expect(event.overridden).toBe(true);
  });

  it("the event is a plain data object (no runtime @ever-zero/plugin import leaked into core)", () => {
    const binding = applyPrecedence("memory", ROOT, []);
    const event = bindingEvent(binding!, []);
    expect(event.name).toBe("ever.layout.binding");
    expect(Array.isArray(event.alternatives)).toBe(true);
  });
});
