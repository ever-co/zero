/**
 * export-core fidelity honesty contract (FR-009, NFR-002). Closes a mutant that
 * SURVIVED the existing fidelity suite:
 *
 *  - F1: `isValidElementFidelity` whitespace-only-note rejection. The honesty contract requires a
 *        NON-EMPTY note for any non-`full` element. The existing suite tests a MISSING note, but never
 *        a note of ONLY whitespace ("   "). A mutant that relaxed `note.trim() === ""` to `note === ""`
 *        survived — a blank-but-present note would have been wrongly accepted as an honest explanation.
 *
 * Also locks `gradeElements` rejecting a complete set in which a lossy element carries a whitespace
 * note (the gate must not silently pass a faked explanation).
 */

import { describe, expect, it } from "vitest";
import type { AgentElement, ElementFidelity } from "../src/contracts.js";
import { AGENT_ELEMENTS } from "../src/contracts.js";
import { gradeElements, isValidElementFidelity } from "../src/fidelity.js";

describe("fidelity rejects a whitespace-only note (F1, honesty contract)", () => {
  it("a non-full element with a note of ONLY whitespace is INVALID", () => {
    const spaces: ElementFidelity = { element: "hooks", level: "absent", note: "   " };
    expect(isValidElementFidelity(spaces)).toBe(false);

    const tabs: ElementFidelity = { element: "memory", level: "partial", note: "\t\n " };
    expect(isValidElementFidelity(tabs)).toBe(false);
  });

  it("a non-full element with a real (trimmed-non-empty) note is valid", () => {
    const real: ElementFidelity = { element: "hooks", level: "absent", note: "no hook surface" };
    expect(isValidElementFidelity(real)).toBe(true);
  });

  it("gradeElements REFUSES a complete set whose lossy element carries a whitespace-only note", () => {
    // Build a complete ten-element set: every element 'full' EXCEPT one 'absent' with a blank note.
    const elements: ElementFidelity[] = AGENT_ELEMENTS.map((el: AgentElement) =>
      el === "sandbox"
        ? { element: el, level: "absent", note: "  " } // blank note → must be refused
        : { element: el, level: "full" },
    );
    expect(() => gradeElements(elements)).toThrow(/note|FR-009/i);
  });
});
