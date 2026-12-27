/**
 * @ever-zero/export-core — per-target expected fixtures (T006).
 *
 * Role: the expected per-element fidelity grades for the fixture agent against representative targets,
 * validated against the `AdapterFidelity`/`ElementFidelity` shapes in the vendored contract. The
 * GRADING VOCAB is the AUTHORITATIVE `'full'|'partial'|'absent'` (the vendored contract + the landed
 * core `FidelityMap`), NOT the spec prose `fully|partial|none`. `subagents` + `hooks` are the
 * commonly-lossy elements. Every entry for a non-`full` level carries a REQUIRED `note` (the honesty
 * contract, FR-009/Principle 5).
 *
 * FR/CON: FR-002, FR-009, FR-015.
 */

import type { AgentElement, ElementFidelity } from "../../../src/contracts.js";

/** A prose-only target (e.g. cursor/copilot): tools/skills/subagents/hooks/workflows/channels lossy. */
export const EXPECTED_PROSE_ELEMENTS: readonly ElementFidelity[] = [
  { element: "instructions", level: "full" },
  { element: "tools", level: "partial", note: "tool contracts as prose; no executable bodies" },
  { element: "skills", level: "partial", note: "skills inlined as prose, not portable modules" },
  { element: "subagents", level: "absent", note: "no sub-agent concept" },
  { element: "memory", level: "partial", note: "memory conventions documented, not enforced" },
  { element: "hooks", level: "absent", note: "no lifecycle hooks" },
  { element: "workflows", level: "absent", note: "no declarative workflow runner" },
  { element: "channels", level: "absent", note: "export is not a runtime; no inbound channels" },
  { element: "sandbox", level: "absent", note: "no sandbox selection" },
  { element: "model", level: "partial", note: "model noted, not enforced" },
];

/** A skills target (e.g. claude-code): instructions/skills/model full; subagents/hooks lossy. */
export const EXPECTED_SKILLS_ELEMENTS: readonly ElementFidelity[] = [
  { element: "instructions", level: "full" },
  { element: "tools", level: "full" },
  { element: "skills", level: "full" },
  { element: "subagents", level: "partial", note: "sub-agents mapped to skill modules, not isolated" },
  { element: "memory", level: "partial", note: "memory via project conventions" },
  { element: "hooks", level: "absent", note: "no lifecycle hook surface" },
  { element: "workflows", level: "partial", note: "workflows as instruction steps" },
  { element: "channels", level: "absent", note: "export is not a runtime; no inbound channels" },
  { element: "sandbox", level: "partial", note: "sandbox documented, not provisioned" },
  { element: "model", level: "full" },
];

/** The exact ten elements, in order (mirrors AGENT_ELEMENTS) — for completeness assertions. */
export const EXPECTED_ELEMENT_ORDER: readonly AgentElement[] = [
  "instructions",
  "tools",
  "skills",
  "subagents",
  "memory",
  "hooks",
  "workflows",
  "channels",
  "sandbox",
  "model",
];
