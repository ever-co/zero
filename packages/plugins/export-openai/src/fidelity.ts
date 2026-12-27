/**
 * @ever-zero/export-openai — the HONEST declared fidelity for the OpenAI Agents SDK target (FR-009).
 *
 * Role: publish, per the ten canonical `AGENT_ELEMENTS`, what an OpenAI Agents-SDK program (an agent
 * plus typed tools) CAN express — `'full' | 'partial' | 'absent'`, each lossy element carrying a
 * REQUIRED, truthful note (Principle 5). The Agents SDK is a `code` target: instructions/model are
 * `full`; tools are `partial` (typed bodies are generated via the AI path); skills/hooks/channels/
 * sandbox are `absent` (no portable equivalent); sub-agents and memory are `partial`.
 *
 * FR/CON: FR-009 (honest per-element fidelity), NFR-002 (a lossy element is reported, never faked).
 */

import { buildAdapterFidelity, type AdapterFidelity } from "@ever-zero/export-core";

/** The static, repo-independent fidelity the OpenAI Agents SDK adapter declares (validated complete). */
export const openaiFidelity: AdapterFidelity = buildAdapterFidelity("openai", [
  { element: "instructions", level: "full" },
  {
    element: "tools",
    level: "partial",
    note: "tool contracts map to typed function tools; non-1:1 bodies are generated via the AI path.",
  },
  {
    element: "skills",
    level: "absent",
    note: "the Agents SDK has no Agent-Skills equivalent; SKILL.md modules are not exported here.",
  },
  {
    element: "subagents",
    level: "partial",
    note: "sub-agents map to handoffs; nested tool/skill scoping is flattened.",
  },
  {
    element: "memory",
    level: "partial",
    note: "memory maps to session state conventions; there is no portable persistent store.",
  },
  {
    element: "hooks",
    level: "absent",
    note: "Ever Zero lifecycle hooks have no Agents-SDK equivalent.",
  },
  {
    element: "workflows",
    level: "partial",
    note: "declarative workflows are emitted as orchestration code, not a native step engine.",
  },
  {
    element: "channels",
    level: "absent",
    note: "inbound messaging surfaces are a runtime concern; an exported program is not a runtime.",
  },
  {
    element: "sandbox",
    level: "absent",
    note: "the execution environment is host-defined; no sandbox selection is exported.",
  },
  { element: "model", level: "full" },
]);
