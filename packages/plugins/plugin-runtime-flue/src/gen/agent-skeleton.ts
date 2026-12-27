/**
 * @ever-zero/plugin-runtime-flue · gen/agent-skeleton.ts — the DETERMINISTIC Flue agent scaffold renderer.
 *
 * Role (044, FR-005/FR-006): emit a byte-stable `agents/<name>.ts` in Flue's exact `createAgent`
 *   shape (the `@flue/runtime` (+`/node`) imports, the `import … with { type: 'skill' }` assertion,
 *   the typed-tool spread) from facts + `ever.yml` with NO model call. Same facts → identical bytes
 *   (Principle 3). This is a Flue specific the 037 target supplies; the 037 driver owns gather/dispatch/
 *   cache/write. The generated source is a BUILD artifact (born Untrusted), never a fact (P1).
 *
 * Integration discipline (044, the @ever-zero/deploy-vercel precedent): the emitted module imports ONLY
 *   Flue's published surface (`@flue/runtime` (+`/node`)); no Flue internal, no pi-ai directly.
 *
 * Implemented (T020). Pure + deterministic.
 */

import { renderSandboxField, renderMcpField } from "./field-maps.js";
import type { FlueSandboxHost } from "../config.js";

/** The inputs `renderFlueAgent` reads (presence/shape, not fact bytes). */
export interface FlueAgentFacts {
  /** The agent module name (the `agents/<name>.ts` slot). */
  readonly name: string;
  /** The pi-ai model string (e.g. "anthropic/claude-sonnet-4-6"); a FIELD, not the handler. */
  readonly model: string;
  /** The assembled identity/instructions text. */
  readonly instructions: string;
  /** Skill slot names imported with `{ type: 'skill' }`. */
  readonly skills?: readonly string[];
  /** Typed-tool module names spread into the agent. */
  readonly tools?: readonly string[];
  /** The sandbox host the scaffold annotates (default `ever`). */
  readonly sandbox?: FlueSandboxHost;
  /** The MCP backend the scaffold annotates (default `ever`). */
  readonly mcp?: "ever" | "runtime";
  /**
   * OPT-IN deploy escalation (FR-023): when `true` the scaffold emits `export const route` (Flue's
   * Hono request handler) so the agent is reachable as a deployed service. The DEFAULT (in-process)
   * omits it entirely — selecting Flue changes no default deploy target (additive; deploy.ts owns the
   * provisioning leg). Byte-stable when set.
   */
  readonly deploy?: boolean;
}

/** The provenance banner marking the file as a generated build artifact (never a fact; P1/P10). */
const BANNER =
  "/**\n" +
  " * @ever-generated — DO NOT EDIT. Materialized from facts for the opt-in Flue runtime\n" +
  " * (runtime:flue) via the 037 generation layer. Born Untrusted; cleared by the eval + policy\n" +
  " * gates. Regenerate by editing the source facts, not this file.\n" +
  " * @generated\n" +
  " */";

/** A safe TS identifier for a tool module namespace import (deterministic). */
function toolIdent(name: string): string {
  const safe = name.replace(/[^A-Za-z0-9_$]/g, "_");
  return /^[A-Za-z_$]/.test(safe) ? safe : `_${safe}`;
}

/** A safe TS identifier for a skill import binding. */
function skillIdent(name: string): string {
  return `${toolIdent(name)}Skill`;
}

/** Encode a JS string literal deterministically (double-quoted, JSON-escaped). */
function lit(value: string): string {
  return JSON.stringify(value);
}

/**
 * Render the deterministic `agents/<name>.ts` source (UTF-8), byte-stable for given facts.
 *
 * The shape is Flue's published `createAgent(() => ({ ... }))` default-export, with:
 *   - `import { createAgent } from "@flue/runtime"` + `import { ... } from "@flue/runtime/node"`;
 *   - `import <ident> from "../skills/<n>/SKILL.md" with { type: "skill" }` per skill (lazy-loaded);
 *   - `import * as <ident> from "../tools/<n>.ts"` per typed tool, spread into the agent's tools;
 *   - `model`/`instructions` mapped 1:1 (no model call); sandbox + MCP annotated deterministically.
 */
export function renderFlueAgent(facts: FlueAgentFacts): string {
  const skills = facts.skills ?? [];
  const tools = facts.tools ?? [];
  const sandbox = facts.sandbox ?? "ever";
  const mcp = facts.mcp ?? "ever";

  const lines: string[] = [];
  lines.push(BANNER);
  lines.push("");
  // Flue's PUBLISHED surface only (integration discipline; no Flue internal, no pi-ai).
  lines.push('import { createAgent } from "@flue/runtime";');
  lines.push('import { serve } from "@flue/runtime/node";');
  // Skills: imported with the `{ type: "skill" }` assertion (lazy three-level disclosure).
  for (const s of skills) {
    lines.push(`import ${skillIdent(s)} from "../skills/${s}/SKILL.md" with { type: "skill" };`);
  }
  // Typed tools: namespace imports spread into the agent.
  for (const t of tools) {
    lines.push(`import * as ${toolIdent(t)} from "../tools/${t}.ts";`);
  }
  lines.push("");
  lines.push(`// ${renderSandboxField(sandbox)}`);
  lines.push(`// ${renderMcpField({ mcp })}`);
  lines.push("");
  // The default (in-process) emits the anonymous default export (byte-stable). The deploy opt-in binds
  // the agent to a named const so `export const route` can reference it — additive, behind `deploy`.
  const deploy = facts.deploy === true;
  lines.push(`${deploy ? "const agent = " : "export default "}createAgent(() => ({`);
  lines.push(`  name: ${lit(facts.name)},`);
  lines.push(`  model: ${lit(facts.model)},`);
  lines.push(`  instructions: ${lit(facts.instructions)},`);
  if (skills.length > 0) {
    lines.push(`  skills: [${skills.map((s) => skillIdent(s)).join(", ")}],`);
  }
  if (tools.length > 0) {
    lines.push(`  tools: { ${tools.map((t) => `...${toolIdent(t)}`).join(", ")} },`);
  }
  lines.push("}));");
  lines.push("");
  // `serve` is referenced in a type-only export so the import is never tree-shaken away nor invoked
  // at module load (the in-process leg drives turns; the deploy leg opts into serve()).
  lines.push("export type FlueServe = typeof serve;");
  // OPT-IN deploy escalation (FR-023): emit Flue's Hono `route` handler ONLY when deploy is selected,
  // and re-export the named agent as the default. The default (in-process) omits BOTH entirely —
  // selecting Flue changes no default deploy target.
  if (deploy) {
    lines.push("");
    lines.push("export default agent;");
    lines.push("// deploy opt-in (runtime.flue.mode: deploy) — the reachable Hono request handler.");
    lines.push("export const route = serve(agent);");
  }
  lines.push("");

  return lines.join("\n");
}
