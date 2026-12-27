/**
 * @ever-zero/plugin-runtime-flue · bridge/mcp.ts — the MCP backend selector (defaults to Ever Zero's).
 *
 * Role (044, FR-020): resolve the MCP backend — `@ever-zero/plugin-proto-mcp` (the DEFAULT) ↔ Flue's own
 *   `@modelcontextprotocol/sdk` (OPT-IN). A thin selector over public surfaces, defaulting to Ever Zero's;
 *   selecting the Flue runtime NEVER silently changes the MCP backend.
 *
 * Implemented (T028). Pure + deterministic; the backend module is named, not imported.
 */

/** The MCP backend choice (mirrors the sandbox host choice: `ever` default / `runtime` opt-in). */
export type FlueMcpBackend = "ever" | "runtime";

/** The resolved MCP wiring: which backend + the module that provides it (named, not loaded). */
export interface ResolvedMcp {
  readonly backend: FlueMcpBackend;
  /** The module name that provides the backend (no live import here). */
  readonly module: string;
}

/**
 * Resolve the MCP wiring for the selected backend:
 *   - `ever` (DEFAULT) → `@ever-zero/plugin-proto-mcp`;
 *   - `runtime` (OPT-IN) → Flue's own `@modelcontextprotocol/sdk`.
 * The returned `backend` is EXACTLY the requested choice — never silently switched.
 */
export function resolveMcp(backend: FlueMcpBackend): ResolvedMcp {
  return backend === "runtime"
    ? { backend: "runtime", module: "@modelcontextprotocol/sdk" }
    : { backend: "ever", module: "@ever-zero/plugin-proto-mcp" };
}
