/**
 * @ever-zero/export-codex — the HONEST declared fidelity for the Codex target (FR-009).
 *
 * Role: publish, per the ten canonical AGENT_ELEMENTS, what a Codex agent artifact CAN express —
 * 'full' | 'partial' | 'absent', each lossy element carrying a REQUIRED, truthful note (Principle 5).
 * Codex is a prose/config target with a coding-agent execution model: instructions are full; tools/
 * memory/model/sandbox are partial; skills/sub-agents/hooks/workflows/channels are absent.
 *
 * FR/CON: FR-009 (honest per-element fidelity), NFR-002 (a lossy element is reported, never faked).
 */

import { buildAdapterFidelity, type AdapterFidelity } from "@ever-zero/export-core";

/** The static, repo-independent fidelity the Codex adapter declares (validated complete). */
export const codexFidelity: AdapterFidelity = buildAdapterFidelity("codex", [
  { element: "instructions", level: "full" },
  {
    element: "tools",
    level: "partial",
    note: "tools map to allowed-command guidance; arbitrary tool bodies are not exported.",
  },
  {
    element: "skills",
    level: "absent",
    note: "Codex has no Agent-Skills equivalent; SKILL.md modules are not exported here.",
  },
  {
    element: "subagents",
    level: "absent",
    note: "the Codex agent artifact has no native sub-agent model.",
  },
  {
    element: "memory",
    level: "partial",
    note: "memory maps to AGENTS.md conventions; there is no portable persistent store.",
  },
  {
    element: "hooks",
    level: "absent",
    note: "Ever Zero lifecycle hooks have no Codex equivalent.",
  },
  {
    element: "workflows",
    level: "absent",
    note: "the Codex artifact has no native step/workflow engine.",
  },
  {
    element: "channels",
    level: "absent",
    note: "inbound messaging surfaces are a runtime concern; the artifact is not a runtime.",
  },
  {
    element: "sandbox",
    level: "partial",
    note: "sandbox maps to the Codex approval/sandbox mode hint; the exact policy is host-defined.",
  },
  {
    element: "model",
    level: "partial",
    note: "model preference is recorded as guidance; Codex selects the model at run time.",
  },
]);
