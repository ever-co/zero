/**
 * @ever-zero/export-claude-code — the HONEST declared fidelity for the Claude Code target (FR-009).
 *
 * Role: publish, per the ten canonical `AGENT_ELEMENTS`, what a portable Claude Code agent project
 * (instructions + Agent-Skills + MCP tools) CAN express — `'full' | 'partial' | 'absent'`, each lossy
 * element carrying a REQUIRED, truthful note (the honesty contract, Principle 5). Claude Code is the
 * highest-fidelity target (it shares Ever Zero's agent shape): instructions/skills/memory/model are `full`;
 * sub-agents and hooks are the commonly-lossy elements; channels are `absent` (export is not a runtime).
 *
 * FR/CON: FR-009 (honest per-element fidelity), NFR-002 (a lossy element is reported, never faked).
 */

import { buildAdapterFidelity, type AdapterFidelity } from "@ever-zero/export-core";

/** The static, repo-independent fidelity the Claude Code adapter declares (validated complete). */
export const claudeCodeFidelity: AdapterFidelity = buildAdapterFidelity("claude-code", [
  { element: "instructions", level: "full" },
  { element: "tools", level: "full" },
  { element: "skills", level: "full" },
  {
    element: "subagents",
    level: "partial",
    note: "sub-agents map to Task subagents; nested tool/skill scoping is flattened.",
  },
  { element: "memory", level: "full" },
  {
    element: "hooks",
    level: "partial",
    note: "lifecycle hooks map to settings hooks; non-shell hook bodies are not portable.",
  },
  {
    element: "workflows",
    level: "partial",
    note: "declarative workflows are emitted as instructions; there is no native step engine.",
  },
  {
    element: "channels",
    level: "absent",
    note: "inbound messaging surfaces are a runtime concern; an exported project is not a runtime.",
  },
  {
    element: "sandbox",
    level: "partial",
    note: "sandbox selection is recorded as guidance; the exact execution environment is host-defined.",
  },
  { element: "model", level: "full" },
]);
