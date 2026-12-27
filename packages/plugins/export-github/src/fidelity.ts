/**
 * @ever-zero/export-github — the HONEST declared fidelity for the GitHub Models target (FR-009).
 *
 * Role: publish, per the ten canonical AGENT_ELEMENTS, what a GitHub Models prompt/config artifact CAN
 * express — 'full' | 'partial' | 'absent', each lossy element carrying a REQUIRED, truthful note
 * (Principle 5). GitHub Models is a prose/config target (a .prompt.yml): instructions/model are full;
 * tools are partial (function declarations only); skills/sub-agents/memory/hooks/workflows/channels/
 * sandbox are absent. It is the only key-bearing prose target — but ONLY for the opt-in publish leg;
 * `0 export github` itself is creds-free (its package.json ever.needs declares empty network/secrets).
 *
 * FR/CON: FR-009 (honest per-element fidelity), FR-012 (secrets by name, publish leg only),
 *   NFR-002 (a lossy element is reported, never faked).
 */

import { buildAdapterFidelity, type AdapterFidelity } from "@ever-zero/export-core";

/** The static, repo-independent fidelity the GitHub Models adapter declares (validated complete). */
export const githubFidelity: AdapterFidelity = buildAdapterFidelity("github", [
  { element: "instructions", level: "full" },
  {
    element: "tools",
    level: "partial",
    note: "tools map to function declarations in the prompt config; tool bodies are not exported.",
  },
  {
    element: "skills",
    level: "absent",
    note: "GitHub Models has no Agent-Skills equivalent; SKILL.md modules are not exported here.",
  },
  {
    element: "subagents",
    level: "absent",
    note: "the GitHub Models prompt artifact has no native sub-agent model.",
  },
  {
    element: "memory",
    level: "absent",
    note: "a GitHub Models prompt config has no persistent memory model.",
  },
  {
    element: "hooks",
    level: "absent",
    note: "Ever Zero lifecycle hooks have no GitHub Models equivalent.",
  },
  {
    element: "workflows",
    level: "absent",
    note: "a GitHub Models prompt config has no native step/workflow engine.",
  },
  {
    element: "channels",
    level: "absent",
    note: "inbound messaging surfaces are a runtime concern; the prompt config is not a runtime.",
  },
  {
    element: "sandbox",
    level: "absent",
    note: "the execution environment is host-defined; no sandbox selection is exported.",
  },
  { element: "model", level: "full" },
]);
