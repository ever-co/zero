/**
 * @ever-zero/proto-mcp — the MCP surface entities (generated from the data definition) plus the shared
 * `Intent` and `Projection` anchors. Mirrors docs/specs/009-interface-protocols/contracts/mcp-surface.contract.ts
 * and data-model.md §5/§3/§4.
 *
 * The load-bearing invariant: ONE DataDefinition -> ONE Intent -> ONE ResponsePlan -> MANY
 * Projections; surfaces diverge only at the last lowering (§3, §42 p. 106, §65.1).
 *
 * Spec: FR-002, FR-005, FR-010, FR-011, FR-013, FR-014.
 */

import type { StandardSchemaV1 } from "@ever-zero/core";
import type { Capability } from "./data-definition.js";

/* ------------------------------------------------------------------ the shared intent (D6) */

/**
 * Both `GET /jobs?team=robotics` and `tools/call list_jobs{team}` normalize to THIS (FR-010).
 * Argument *encoding* differs across audiences; the `Intent` MUST NOT (§42 p. 106, Edge Case).
 */
export interface Intent {
  readonly collection: string;
  readonly filter?: Record<string, unknown>;
  /** A single-record fetch (get_<collection>) carries an id; list tools omit it. */
  readonly id?: string;
  // selection / pagination — identical across audiences (§42 p. 106)
}

/* ------------------------------------------------------------------ MCP units (generated) */

/** One generated MCP tool. Args are typed from the collection's filterable fields (FR-013). */
export interface McpTool {
  /** Default mapping (D5): `list_<collection>` and `get_<collection>` (read-first). */
  readonly name: string;
  /** Validates inbound args against the schema before the call resolves to an Intent (FR-013). */
  readonly input: StandardSchemaV1;
  /** 'read' by default; 'act' is opt-in per collection/field, gated on D11 (auth). */
  readonly capability: Capability;
  readonly description?: string;
  /** The collection this tool reads — used by `mapCallToIntent`. */
  readonly collection: string;
  /** The kind of read this tool performs (drives intent shape). */
  readonly kind: "list" | "get";
}

/** One generated MCP resource (read). Stable, addressable URI (NFR-006). */
export interface McpResource {
  readonly uri: string;
  readonly collection: string;
  readonly name: string;
  readonly description?: string;
}

/** One generated MCP prompt, derived from `CollectionDef.guidance` (§72.5). */
export interface McpPrompt {
  readonly name: string;
  /** The guidance text the prompt is derived from. */
  readonly from: string;
  readonly collection: string;
}

/** The full generated MCP surface for a data definition. */
export interface McpSurface {
  readonly tools: readonly McpTool[];
  readonly resources: readonly McpResource[];
  readonly prompts: readonly McpPrompt[];
}

/* ------------------------------------------------------------------ projection (the exit ramp) */

/** An MCP result is always `agent-json` — one plan, projected per audience (§3, FR-011). */
export type Audience = "human-html" | "agent-json" | "agent-markdown";

/** The cheap, deterministic lowering of ONE plan to a target representation (§3, NFR-005). */
export interface Projection {
  readonly audience: Audience;
  readonly contentType: string;
  readonly body: string;
}

/**
 * The shared response plan re-used from 004 (@ever-zero/core / @ever-zero/runtime). The protocol layer does
 * NOT define a second plan — it only lowers this one (FR-010, FR-011). Kept structural here so the
 * plugin compiles before 004 publishes the concrete `UIPlan`/`RenderPlan` export.
 *
 * TODO(M4): replace with `import type { RenderPlan } from "@ever-zero/runtime"` (or `UIPlan` from
 *   @ever-zero/core) once the render-IR export is wired into this package's dependency graph; no call
 *   site changes — only the source of this type moves.
 */
export interface ResponsePlan {
  readonly catalogId?: string;
  readonly meta?: {
    readonly intent?: string;
    readonly dataVersion?: string;
    readonly seed?: string;
  };
  /** The grounded records the plan was built from — projected into the MCP tool result. */
  readonly records?: readonly Record<string, unknown>[];
  /**
   * Provenance the guard asserts is present (FR-014). Each entry is a `SourceRef` payload: the
   * optional `id` is the canonical citation key (`@ever-zero/core`'s `isSourceRefPayload` requires it to
   * admit the entry as grounding evidence), and `uri` is an equivalent admissible key. A served
   * record's `_source` may cite EITHER — entries that carry only a `uri` are accepted by this MCP
   * guard, but a cross-surface guard (e.g. `@ever-zero/proto-rest`) keys on `id`, so the day-0 readers
   * emit both (see `localDataRepoResolver`).
   */
  readonly provenance?: readonly {
    readonly id?: string;
    readonly uri: string;
    readonly dataVersion?: string;
  }[];
}

/* ------------------------------------------------------------------ MCP tool-call result shape */

/**
 * The MCP SDK tool-result content block. The SDK accepts `{ content: [{ type: 'text', text }] }`;
 * we model it minimally and correctly rather than importing the SDK's deep result types (which
 * skipLibCheck would let pass but whose exact name we keep at arm's length).
 */
export interface McpTextContent {
  readonly type: "text";
  readonly text: string;
}

export interface McpToolResult {
  readonly content: McpTextContent[];
  /** Set true when the call was rejected (bad args / ungrounded) so the agent sees an error. */
  readonly isError?: boolean;
}
