/**
 * @ever-zero/export-gemini — the HONEST declared fidelity for the Gemini target (FR-009).
 *
 * Role: publish, per the ten canonical AGENT_ELEMENTS, what a Gemini-family agent/config artifact CAN
 * express — 'full' | 'partial' | 'absent', each lossy element carrying a REQUIRED, truthful note
 * (Principle 5). Gemini is a prose/config target: instructions/model are full; tools are partial
 * (function-calling declarations only, no portable body); skills/sub-agents/hooks/workflows/channels/
 * sandbox are absent; memory is partial.
 *
 * FR/CON: FR-009 (honest per-element fidelity), NFR-002 (a lossy element is reported, never faked).
 */

import { buildAdapterFidelity, type AdapterFidelity } from "@ever-zero/export-core";

/** The static, repo-independent fidelity the Gemini adapter declares (validated complete). */
export const geminiFidelity: AdapterFidelity = buildAdapterFidelity("gemini", [
  { element: "instructions", level: "full" },
  {
    element: "tools",
    level: "partial",
    note: "tools map to function-calling declarations; tool bodies are not part of the artifact.",
  },
  {
    element: "skills",
    level: "absent",
    note: "Gemini has no Agent-Skills equivalent; SKILL.md modules are not exported here.",
  },
  {
    element: "subagents",
    level: "absent",
    note: "the Gemini config artifact has no native sub-agent model.",
  },
  {
    element: "memory",
    level: "partial",
    note: "memory maps to system-instruction conventions; there is no portable persistent store.",
  },
  {
    element: "hooks",
    level: "absent",
    note: "Ever Zero lifecycle hooks have no Gemini-config equivalent.",
  },
  {
    element: "workflows",
    level: "absent",
    note: "a Gemini config has no native step/workflow engine.",
  },
  {
    element: "channels",
    level: "absent",
    note: "inbound messaging surfaces are a runtime concern; an exported config is not a runtime.",
  },
  {
    element: "sandbox",
    level: "absent",
    note: "the execution environment is host-defined; no sandbox selection is exported.",
  },
  { element: "model", level: "full" },
]);
