/**
 * @ever-zero/export-crewai — the HONEST declared fidelity for the CrewAI target (FR-009).
 *
 * Role: publish, per the ten canonical AGENT_ELEMENTS, what a CrewAI crew/agent definition CAN
 * express — 'full' | 'partial' | 'absent', each lossy element carrying a REQUIRED, truthful note
 * (Principle 5). CrewAI is a code target with a native multi-agent crew model: instructions/model
 * are full and sub-agents + workflows map well (crew agents + tasks); tools are partial (typed
 * bodies via the AI path); skills/hooks/channels/sandbox are absent; memory is partial.
 *
 * FR/CON: FR-009 (honest per-element fidelity), NFR-002 (a lossy element is reported, never faked).
 */

import { buildAdapterFidelity, type AdapterFidelity } from "@ever-zero/export-core";

/** The static, repo-independent fidelity the CrewAI adapter declares (validated complete). */
export const crewaiFidelity: AdapterFidelity = buildAdapterFidelity("crewai", [
  { element: "instructions", level: "full" },
  {
    element: "tools",
    level: "partial",
    note: "tool contracts map to CrewAI tools; non-1:1 bodies are generated via the AI path.",
  },
  {
    element: "skills",
    level: "absent",
    note: "CrewAI has no Agent-Skills equivalent; SKILL.md modules are not exported here.",
  },
  { element: "subagents", level: "full" },
  {
    element: "memory",
    level: "partial",
    note: "memory maps to CrewAI memory settings; there is no portable persistent store.",
  },
  {
    element: "hooks",
    level: "absent",
    note: "Ever Zero lifecycle hooks have no CrewAI equivalent.",
  },
  { element: "workflows", level: "full" },
  {
    element: "channels",
    level: "absent",
    note: "inbound messaging surfaces are a runtime concern; an exported crew is not a runtime.",
  },
  {
    element: "sandbox",
    level: "absent",
    note: "the execution environment is host-defined; no sandbox selection is exported.",
  },
  { element: "model", level: "full" },
]);
