/**
 * PROPERTY tests for the export-core fidelity surface (fidelity.ts).
 *
 * `buildAdapterFidelity(...).toFidelityMap()` is the HONESTY projection: a published per-element grade
 * must reach a consumer (`0 export --explain`) VERBATIM — no element silently upgraded, dropped, or
 * relabelled (FR-009, NFR-002). `gradeElements` is the completeness gate. Invariants over thousands of
 * generated element sets:
 *
 *   - VERBATIM FIDELITY MAP: toFidelityMap() carries every element->level pair exactly, for all ten,
 *     with no extra/missing keys. (a leak here = a dishonest lossiness report)
 *   - COMPLETENESS GATE: gradeElements accepts EXACTLY a complete, dup-free, valid ten-set and throws
 *     on any incomplete / duplicate / invalid (missing-note) set.
 *   - HONESTY GUARD: a non-'full' grade WITHOUT a non-empty note is rejected (isValidElementFidelity).
 *   - ORDER INDEPENDENCE: the fidelity map is identical regardless of element input order.
 *   - IMMUTABILITY: gradeElements returns a frozen list.
 */

import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  buildAdapterFidelity,
  gradeElements,
  isValidElementFidelity,
  ELEMENT_LEVELS,
} from "../src/fidelity.js";
import { AGENT_ELEMENTS, EXPORT_TARGETS, type ElementFidelity } from "../src/contracts.js";

const arbLevel = fc.constantFrom(...ELEMENT_LEVELS);
const arbNote = fc.string({ minLength: 1, maxLength: 30 }).map((s) => `${s}x`); // guaranteed non-blank
const arbTarget = fc.constantFrom(...EXPORT_TARGETS);

/** A VALID grade for one element: a note iff level !== 'full' (the honesty contract). */
function arbGradeFor(element: (typeof AGENT_ELEMENTS)[number]): fc.Arbitrary<ElementFidelity> {
  return arbLevel.chain((level) =>
    level === "full"
      ? fc.constant({ element, level } as ElementFidelity)
      : arbNote.map((note) => ({ element, level, note }) as ElementFidelity),
  );
}

/** A complete, valid, dup-free element set in canonical order. */
const arbCompleteSet: fc.Arbitrary<ElementFidelity[]> = fc.tuple(
  ...AGENT_ELEMENTS.map((el) => arbGradeFor(el)),
) as unknown as fc.Arbitrary<ElementFidelity[]>;

/** The SAME complete set paired with one of its own permutations (so the maps must match). */
const arbSetWithPermutation = arbCompleteSet.chain((set) =>
  fc
    .shuffledSubarray(set, { minLength: set.length, maxLength: set.length })
    .map((permuted) => ({ set, permuted })),
);

describe("fidelity — VERBATIM map projection", () => {
  it("toFidelityMap carries every element->level pair EXACTLY (no upgrade/drop/relabel)", () => {
    fc.assert(
      fc.property(arbTarget, arbCompleteSet, (target, set) => {
        const map = buildAdapterFidelity(target, set).toFidelityMap();
        // exactly the ten keys, no more no less
        expect(map.size).toBe(AGENT_ELEMENTS.length);
        for (const g of set) {
          expect(map.get(g.element)).toBe(g.level);
        }
        // no key outside the canonical ten
        for (const k of map.keys()) {
          expect((AGENT_ELEMENTS as readonly string[]).includes(k)).toBe(true);
        }
      }),
    );
  });

  it("ORDER INDEPENDENCE: a permuted element set yields the SAME fidelity map", () => {
    fc.assert(
      fc.property(arbTarget, arbSetWithPermutation, (target, { set, permuted }) => {
        const a = buildAdapterFidelity(target, set).toFidelityMap();
        const b = buildAdapterFidelity(target, permuted).toFidelityMap();
        expect([...a.entries()].sort()).toEqual([...b.entries()].sort());
      }),
    );
  });

  it("the built AdapterFidelity echoes its target and a complete frozen element list", () => {
    fc.assert(
      fc.property(arbTarget, arbCompleteSet, (target, set) => {
        const af = buildAdapterFidelity(target, set);
        expect(af.target).toBe(target);
        expect(af.elements).toHaveLength(AGENT_ELEMENTS.length);
        expect(Object.isFrozen(af.elements)).toBe(true);
      }),
    );
  });

  it("DETERMINISM: same inputs ⇒ identical map entries", () => {
    fc.assert(
      fc.property(arbTarget, arbCompleteSet, (target, set) => {
        const a = [...buildAdapterFidelity(target, set).toFidelityMap().entries()].sort();
        const b = [...buildAdapterFidelity(target, set).toFidelityMap().entries()].sort();
        expect(a).toEqual(b);
      }),
    );
  });
});

describe("gradeElements — completeness gate properties", () => {
  it("ACCEPTS exactly a complete, valid, dup-free ten-set (returns frozen)", () => {
    fc.assert(
      fc.property(arbCompleteSet, (set) => {
        const graded = gradeElements(set);
        expect(graded).toHaveLength(AGENT_ELEMENTS.length);
        expect(Object.isFrozen(graded)).toBe(true);
      }),
    );
  });

  it("THROWS on an INCOMPLETE set (any one element removed)", () => {
    fc.assert(
      fc.property(arbCompleteSet, fc.nat({ max: AGENT_ELEMENTS.length - 1 }), (set, dropIdx) => {
        const incomplete = set.filter((_, i) => i !== dropIdx);
        expect(() => gradeElements(incomplete)).toThrow();
      }),
    );
  });

  it("THROWS on a DUPLICATE element (one element scored twice, another missing)", () => {
    fc.assert(
      fc.property(arbCompleteSet, fc.nat({ max: AGENT_ELEMENTS.length - 1 }), (set, dupIdx) => {
        // replace a different slot with a copy of set[dupIdx] ⇒ a dup + a missing element
        const otherIdx = (dupIdx + 1) % set.length;
        const dupped = set.map((g, i) => (i === otherIdx ? { ...set[dupIdx]! } : g));
        expect(() => gradeElements(dupped)).toThrow();
      }),
    );
  });

  it("THROWS when a non-'full' element is MISSING its note (honesty contract)", () => {
    fc.assert(
      fc.property(arbCompleteSet, fc.nat({ max: AGENT_ELEMENTS.length - 1 }), (set, idx) => {
        const broken = set.map((g, i) =>
          i === idx ? ({ element: g.element, level: "partial" } as ElementFidelity) : g,
        );
        expect(() => gradeElements(broken)).toThrow();
      }),
    );
  });
});

describe("isValidElementFidelity — guard properties", () => {
  it("a 'full' grade is valid with or without a note; a lossy grade needs a non-blank note", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...AGENT_ELEMENTS),
        arbLevel,
        fc.option(fc.string(), { nil: undefined }),
        (element, level, note) => {
          const candidate = note === undefined ? { element, level } : { element, level, note };
          const valid = isValidElementFidelity(candidate);
          if (level === "full") {
            expect(valid).toBe(true);
          } else {
            // lossy ⇒ valid iff a non-empty, non-whitespace note is present
            expect(valid).toBe(typeof note === "string" && note.trim() !== "");
          }
        },
      ),
    );
  });

  it("rejects unknown element names and unknown levels", () => {
    fc.assert(
      fc.property(
        fc.string(),
        fc.string(),
        fc.string({ minLength: 1 }),
        (element, level, note) => {
          const knownEl = (AGENT_ELEMENTS as readonly string[]).includes(element);
          const knownLvl = (ELEMENT_LEVELS as readonly string[]).includes(level);
          const valid = isValidElementFidelity({ element, level, note });
          if (!knownEl || !knownLvl) expect(valid).toBe(false);
        },
      ),
    );
  });

  it("never throws on arbitrary input (returns a boolean)", () => {
    fc.assert(
      fc.property(fc.anything(), (v) => {
        expect(() => isValidElementFidelity(v)).not.toThrow();
        expect(typeof isValidElementFidelity(v)).toBe("boolean");
      }),
    );
  });
});
