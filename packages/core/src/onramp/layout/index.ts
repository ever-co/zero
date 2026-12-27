/**
 * @ever-zero/core · onramp/layout/index.ts — the single PURE entry for the always-on native layout-
 * recognition seam (`ProjectLayoutRef`; 036-agent-layout-recognition).
 *
 * Re-exports the VENDORED contract types (the spec copy is authoritative — see ./contract.ts),
 * the closed member-list constants + the least-privilege capability, the per-concept convention
 * path rules (the 'ever' convention reuses the `.ever/` skeleton precedent in ../dotever.ts), the
 * vendored `ever.yml layout:` JSON schema (as data, for a host-side validator), and the
 * `ProjectLayoutRef` token (minted with `defineToken` in @ever-zero/core/src/tokens.ts).
 *
 * NATIVE spec => GENERIC phrasing only. PURE — NO `node:fs` / `node:path`: @ever-zero/core is IO-free by
 * design (Constitution Principle 8). The IO-bound read-only fs recognizer (`LayoutResolver.detect`)
 * lives in @ever-zero/kernel; this package owns ONLY the token + pure types + pure path/normalize rules.
 */

// --- the vendored contract types (authoritative spec names) -------------------
export type {
  Convention,
  Concept,
  LocationSource,
  LayoutBinding,
  ProjectLayout,
  DetectResult,
  DetectOptions,
  LayoutResolver,
  LayoutResolution,
  LayoutValue,
  LayoutOverrides,
  Location,
  LayoutEntry,
  ChosenTier,
  LayoutDecision,
  LayoutBindingEvent,
  LayoutResolverCapability,
} from "./types.js";

// --- closed member lists + the least-privilege capability --------------------
export {
  LAYOUT_CONVENTIONS,
  LAYOUT_CONCEPTS,
  LAYOUT_LOCATION_SOURCES,
  UNION_CONCEPTS,
  isUnionConcept,
  layoutResolverCapability,
} from "./concepts.js";

// --- per-concept convention path rules ('ever' reuses ../dotever.ts) ----------
export {
  DOTEVER_ROOT,
  conceptPath,
  conceptDefaultPath,
  inferConvention,
  splitAgentsMd,
  assemblyOrder,
} from "./conventions.js";
export type { AgentsMdSplit } from "./conventions.js";

// --- the vendored ever.yml `layout:` JSON schema (data; host-side validated) --
export { layoutSchema, layoutSchemaJson } from "./schema.js";

// --- the injected read-only fs reader + the pure recognizer/precedence/merge --
// IO-FREE-CORE SPLIT (Principle 8): @ever-zero/core ships the read-only reader INTERFACE + the pure
// recognizer that consumes it; the kernel supplies a `node:fs`-backed reader at boot. Stubs today
// (T002) — the recognition algorithm lands in a later unit; the seam shape is fixed here.
export type { LayoutFsReader, LayoutFsStat } from "./recognize.js";
export { createLayoutResolver } from "./recognize.js";
export { applyPrecedence, decideConcept, bindingEvent } from "./precedence.js";
export { mergeUnion } from "./merge.js";

// --- the pure ProjectLayout assembler (merge -> precedence -> frozen view) -----
export { assembleProjectLayout, normalizeOverride } from "./project-layout.js";
export type { LayoutScan } from "./project-layout.js";

// --- the always-on resolver token (minted in @ever-zero/core/src/tokens.ts) --------
export { ProjectLayoutRef } from "../../tokens.js";
