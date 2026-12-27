/**
 * @ever-zero/export-copilot — the HONEST declared fidelity for the GitHub Copilot target (FR-009).
 *
 * Role: publish, per the ten canonical AGENT_ELEMENTS, what GitHub Copilot repo instruction files CAN
 * express — 'full' | 'partial' | 'absent', each lossy element carrying a REQUIRED, truthful note
 * (Principle 5). Copilot is the lowest-fidelity prose target (instruction files only): instructions
 * are full; skills/memory are partial; tools/sub-agents/hooks/workflows/channels/sandbox/model are
 * absent (Copilot reads guidance text, it does not host an agent runtime).
 *
 * FR/CON: FR-009 (honest per-element fidelity), NFR-002 (a lossy element is reported, never faked).
 */

import { buildAdapterFidelity, type AdapterFidelity } from "@ever-zero/export-core";

/** The static, repo-independent fidelity the GitHub Copilot adapter declares (validated complete). */
export const copilotFidelity: AdapterFidelity = buildAdapterFidelity("copilot", [
  { element: "instructions", level: "full" },
  {
    element: "tools",
    level: "absent",
    note: "Copilot instruction files describe intent only; no tool contracts are exported.",
  },
  {
    element: "skills",
    level: "partial",
    note: "skills are inlined as guidance prose; the portable SKILL.md packaging is flattened.",
  },
  {
    element: "subagents",
    level: "absent",
    note: "Copilot instruction files have no sub-agent model.",
  },
  {
    element: "memory",
    level: "partial",
    note: "memory maps to instruction conventions; there is no portable persistent store.",
  },
  {
    element: "hooks",
    level: "absent",
    note: "Ever Zero lifecycle hooks have no Copilot equivalent.",
  },
  {
    element: "workflows",
    level: "absent",
    note: "Copilot instruction files have no step/workflow engine.",
  },
  {
    element: "channels",
    level: "absent",
    note: "inbound messaging surfaces are a runtime concern; instruction files are not a runtime.",
  },
  {
    element: "sandbox",
    level: "absent",
    note: "the execution environment is host-defined; no sandbox selection is exported.",
  },
  {
    element: "model",
    level: "absent",
    note: "Copilot selects its own model; no model selection is exported.",
  },
]);
