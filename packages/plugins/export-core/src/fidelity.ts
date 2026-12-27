/**
 * @ever-zero/export-core — the honest per-element fidelity grade + `AdapterFidelity` builder.
 *
 * Role: the HONEST fidelity surface every `@ever-zero/export-*` adapter publishes. Each of the TEN agent
 * elements (instructions, tools, skills, subagents, memory, hooks, workflows, channels, sandbox,
 * model) is graded `'full' | 'partial' | 'absent'` with a REQUIRED note when not `full` (the honesty
 * contract). `buildAdapterFidelity` validates a COMPLETE element set (exactly the ten, no dupes) and
 * exposes `toFidelityMap()` — the projection into the REAL `@ever-zero/core` `FidelityMap`
 * (`ReadonlyMap<string,'full'|'partial'|'absent'>`), which ALREADY EXISTS in core and is REUSED here,
 * never re-minted (data-model grading-vocab reconciliation).
 *
 * GRADING VOCAB (load-bearing): the vendored contract + the landed core `FidelityMap` use
 * `'full'|'partial'|'absent'` — AUTHORITATIVE over the spec prose `fully|partial|none`.
 *
 * FR/CON: FR-009 (honest per-element fidelity, the ten elements), NFR-002 (honesty — a lossy element
 *   is reported, never faked/omitted/upgraded), acceptance #7.
 */

import type { FidelityMap } from "@ever-zero/core";
import {
  AGENT_ELEMENTS,
  type AdapterFidelity,
  type AgentElement,
  type ElementFidelity,
  type ExportTargetId,
} from "./contracts.js";

// TODO(NEEDS-CLARIFICATION, CL-2): the fidelity ELEMENT SET + grading vocabulary + a machine-readable
// fidelity schema. Working set is the ten AGENT_ELEMENTS graded 'full'|'partial'|'absent' (the
// vendored contract + the landed core FidelityMap are authoritative over the spec prose
// 'fully|partial|none'). Open: whether a finer grade (e.g. 'partial — lossy') and a pinned
// fidelity JSON schema are fixed in this feature or deferred to per-adapter research. Until ratified
// the three-level vocabulary below is the honest floor and is NEVER silently widened/upgraded.

/** The authoritative grade vocabulary (data-model reconciliation). */
export const ELEMENT_LEVELS: readonly ["full", "partial", "absent"] = ["full", "partial", "absent"];

const LEVEL_SET: ReadonlySet<string> = new Set<string>(ELEMENT_LEVELS);
const ELEMENT_SET: ReadonlySet<string> = new Set<string>(AGENT_ELEMENTS);

/**
 * True iff `value` is a structurally valid {@link ElementFidelity}: a known element, a known level,
 * and — the honesty contract — a NON-EMPTY note whenever `level !== 'full'` (FR-009, Principle 5).
 */
export function isValidElementFidelity(value: unknown): value is ElementFidelity {
  if (typeof value !== "object" || value === null) return false;
  const e = value as Partial<ElementFidelity>;
  if (typeof e.element !== "string" || !ELEMENT_SET.has(e.element)) return false;
  if (typeof e.level !== "string" || !LEVEL_SET.has(e.level)) return false;
  if (e.level !== "full") {
    // A lossy element MUST be explained (honest, never silently dropped).
    if (typeof e.note !== "string" || e.note.trim() === "") return false;
  }
  return true;
}

/**
 * Validate a COMPLETE element set: exactly the ten {@link AGENT_ELEMENTS}, each valid, no duplicate,
 * no missing element. Returns the same list (frozen) on success; throws an honest error otherwise.
 * This is the gate every published fidelity declaration passes (FR-009).
 */
export function gradeElements(
  elements: readonly ElementFidelity[],
): readonly ElementFidelity[] {
  const seen = new Set<AgentElement>();
  for (const e of elements) {
    if (!isValidElementFidelity(e)) {
      throw new Error(
        `fidelity: invalid element grade ${JSON.stringify(e)} — a non-"full" element requires a note (FR-009).`,
      );
    }
    if (seen.has(e.element)) {
      throw new Error(`fidelity: duplicate element "${e.element}" — each of the ten is scored once (FR-009).`);
    }
    seen.add(e.element);
  }
  const missing = AGENT_ELEMENTS.filter((el) => !seen.has(el));
  if (missing.length > 0) {
    throw new Error(
      `fidelity: incomplete map — missing element(s) ${missing.join(", ")}; all ten must be scored (FR-009).`,
    );
  }
  return Object.freeze([...elements]);
}

/**
 * Build a validated {@link AdapterFidelity} for a target from a complete element set. The returned
 * `toFidelityMap()` projects into the REAL core {@link FidelityMap} (element -> level) — reused, not
 * re-minted. Throws when the element set is incomplete/malformed (honest, never a partial surface).
 */
export function buildAdapterFidelity(
  target: ExportTargetId,
  elements: readonly ElementFidelity[],
): AdapterFidelity {
  const graded = gradeElements(elements);
  return {
    target,
    elements: graded,
    toFidelityMap(): FidelityMap {
      const map = new Map<string, "full" | "partial" | "absent">();
      for (const e of graded) {
        map.set(e.element, e.level);
      }
      return map as FidelityMap;
    },
  };
}
