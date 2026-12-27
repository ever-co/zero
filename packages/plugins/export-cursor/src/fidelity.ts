/**
 * @ever-zero/export-cursor — the HONEST declared fidelity for the Cursor target (FR-009).
 *
 * Role: publish, per the ten canonical AGENT_ELEMENTS, what Cursor editor agent rules/instructions
 * CAN express — 'full' | 'partial' | 'absent', each lossy element carrying a REQUIRED, truthful note
 * (Principle 5). Cursor is a prose target (rules files): instructions are full; skills/tools/memory/
 * model are partial; sub-agents/hooks/workflows/channels/sandbox are absent.
 *
 * FR/CON: FR-009 (honest per-element fidelity), NFR-002 (a lossy element is reported, never faked).
 */

import { buildAdapterFidelity, type AdapterFidelity } from "@ever-zero/export-core";

/** The static, repo-independent fidelity the Cursor adapter declares (validated complete). */
export const cursorFidelity: AdapterFidelity = buildAdapterFidelity("cursor", [
  { element: "instructions", level: "full" },
  {
    element: "tools",
    level: "partial",
    note: "tools map to MCP server references in the rules; tool bodies are not exported.",
  },
  {
    element: "skills",
    level: "partial",
    note: "skills are inlined into the rules text; the portable SKILL.md packaging is flattened.",
  },
  {
    element: "subagents",
    level: "absent",
    note: "Cursor rules have no native sub-agent model.",
  },
  {
    element: "memory",
    level: "partial",
    note: "memory maps to rules conventions; there is no portable persistent store.",
  },
  {
    element: "hooks",
    level: "absent",
    note: "Ever Zero lifecycle hooks have no Cursor-rules equivalent.",
  },
  {
    element: "workflows",
    level: "absent",
    note: "Cursor rules have no native step/workflow engine.",
  },
  {
    element: "channels",
    level: "absent",
    note: "inbound messaging surfaces are a runtime concern; exported rules are not a runtime.",
  },
  {
    element: "sandbox",
    level: "absent",
    note: "the execution environment is host-defined; no sandbox selection is exported.",
  },
  {
    element: "model",
    level: "partial",
    note: "model preference is recorded as guidance; Cursor selects the model in-editor.",
  },
]);
