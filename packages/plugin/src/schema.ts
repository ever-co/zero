/**
 * @ever-zero/plugin — the Standard-Schema interface a `ToolDef.inputSchema` is typed against (027).
 *
 * The AI-SDK tool field is `inputSchema` (v5+, matching MCP); its value is a Standard-Schema
 * (Zod / Valibot / ArkType all implement the spec). @ever-zero/core already re-exports the
 * `@standard-schema/spec` `StandardSchema<T>` as part of its description layer; we re-export it here
 * so a plugin author's `defineTool({ inputSchema, ... })` is checked against the SAME schema
 * contract the runner (007) validates with — no fork, no vendor (CON-001, Constitution Principle 12).
 *
 * Re-exported as a TYPE only: @ever-zero/plugin carries no schema-runtime dependency.
 */

export type { StandardSchema } from '@ever-zero/core';
