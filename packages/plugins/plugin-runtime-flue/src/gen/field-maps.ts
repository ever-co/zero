/**
 * @ever-zero/plugin-runtime-flue · gen/field-maps.ts — DETERMINISTIC 1:1 field maps (no model call).
 *
 * Role (044, FR-006/FR-013/FR-023): derive the `model` (a pi-ai model STRING, not an AI-SDK/gateway
 *   assumption), `sandbox`, and MCP wiring 1:1 from `ever.yml` + facts. Byte-stable; no
 *   `AgentProvider.generate` call. Flue runs on pi-ai, where the model is a plain `"<vendor>/<name>"`
 *   string — these maps never import a model SDK (NFR-003; checked in no-vendor-leak.test).
 *
 * Implemented (T021). Pure + deterministic (Principle 3).
 */

import type { FlueSandboxHost } from "../config.js";

/**
 * Map a configured model FIELD to a pi-ai model string (e.g. "anthropic/claude-sonnet-4-6"). Accepts
 * either an already-canonical `"<vendor>/<name>"` string (passed through unchanged) or a
 * `{ vendor, name }` record (joined with a single `/`). Deterministic: same field → same string. This
 * is a pi-ai substrate string — NOT an AI-SDK `LanguageModel` object and NOT an AI-gateway handle.
 */
export function toPiAiModelString(model: { vendor: string; name: string } | string): string {
  if (typeof model === "string") return model;
  return `${model.vendor}/${model.name}`;
}

/**
 * The deterministic sandbox wiring fragment for the emitted agent module. `ever` → Ever Zero's own
 * `node:vm` ServerSandbox (the OSS DEFAULT); `runtime` → Flue's own `local()` (OPT-IN). A comment
 * fragment, byte-stable, embedded into the scaffold; the actual backend object is resolved at boot by
 * bridge/sandbox.ts (selecting Flue never silently changes the backend; FR-018/FR-006).
 */
export function renderSandboxField(host: FlueSandboxHost): string {
  return host === "runtime"
    ? "/* sandbox: Flue local() (opt-in) */"
    : "/* sandbox: Ever Zero node:vm (default) */";
}

/**
 * The deterministic MCP/connection wiring fragment for the emitted agent module. Defaults to Ever Zero's
 * `@ever-zero/plugin-proto-mcp`; Flue's `@modelcontextprotocol/sdk` is opt-in. A byte-stable comment
 * fragment; the backend object is resolved at boot by bridge/mcp.ts (FR-020).
 */
export function renderMcpField(facts: { mcp?: "ever" | "runtime" } = {}): string {
  return facts.mcp === "runtime"
    ? "/* mcp: Flue @modelcontextprotocol/sdk (opt-in) */"
    : "/* mcp: Ever Zero @ever-zero/plugin-proto-mcp (default) */";
}
