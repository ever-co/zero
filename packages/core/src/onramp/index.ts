/**
 * @ever-zero/core · onramp/index.ts — the single stable on-ramp CONTRACT entry (011-scaffolder-init, D10).
 *
 * Re-exports the SHARED, PURE on-ramp surface — the typed contract (the classification + detection
 * shapes, the on-ramp inputs/result, the detected-app choice), the accepted config-name constants,
 * the two typed config-name failures (`DuplicateConfigError` / `RootConfigCollisionError`), and the
 * pure `.ever/` skeleton planner (`PlannedFile` + `planDotEverSkeleton*` + its constants) — so the
 * three on-ramps (`create-ever-zero`, bare `0`, `0 init`) consume ONE import surface (`@ever-zero/core/onramp`)
 * and cannot drift (plan D10). The names/shapes are byte-identical to those `create-ever-zero` previously
 * owned; only the canonical home moved (011-scaffolder-init, contract `onramp.contract.ts`).
 *
 * Exposed on its OWN subpath, not the flat `@ever-zero/core` entry, so the structured `DataVersion` etc.
 * on the main entry never collide with these on-ramp names (mirrors `./git` + `./shadow`).
 *
 * PURE TYPES + member-list constants + pure error classes + pure string builders — NO filesystem IO,
 * no `yaml`/`zod` value import. The IO-bound on-ramp ENGINE (the fs scans in autodiscover/
 * classify-dir/detect, the create-only writer in scaffold, and the `yaml`/`zod` ever.yml emitter)
 * stays in `apps/create-ever-zero`: @ever-zero/core is IO-free and dependency-light by design (Principle 8).
 */

// --- the typed on-ramp contract + config-name constants ----------------------
export type {
  DirectoryClassification,
  ContentSummary,
  FolderUse,
  InferredFrom,
  FrameworkId,
  FrameworkSignal,
  DetectionResult,
  SeedSource,
  ModelServing,
  ScaffoldOnboardingInputs,
  OnRampResult,
  DetectedAppChoice,
} from "./contract.js";
export { ACCEPTED_CONFIG_NAMES, ROOT_CONFIG_NAME } from "./contract.js";

// --- the declarative `compliance:` governance block (039-risk-tiers; PURE, vendored) ----------
// The IO-free `compliance:` config surface: `CompliancePolicy` (`{ risk_tier?, kill_switch?, audit?,
// frameworks?(opaque, reserved for 047) }`) + `KillSwitchConfig`/`AuditConfig`, and the VENDORED
// `compliance:` JSON-Schema (`complianceConfigSchema`/`complianceConfigSchemaJson`; the spec copy at
// docs/specs/039-risk-tiers/contracts/compliance-config.schema.json is authoritative). Native,
// generic phrasing — no product/regulator names. Additive (FR-001/017, NFR-006).
export type { CompliancePolicy, KillSwitchConfig as ComplianceKillSwitchConfig, AuditConfig } from "./contract.js";
export { complianceConfigSchema, complianceConfigSchemaJson } from "./contract.js";

// --- the typed config-name failures (pure error classes) ---------------------
export { DuplicateConfigError, RootConfigCollisionError } from "./config-names.js";

// --- the pure `.ever/` skeleton planner --------------------------------------
export type { PlannedFile } from "./dotever.js";
export {
  STATE_VERSION,
  IN_PLACE_INSTRUCTIONS_NOTE,
  planDotEverSkeleton,
  planDotEverSkeletonInPlace,
} from "./dotever.js";

// --- the always-on native layout-recognition seam (036; vendored, PURE) ------
// The `ProjectLayoutRef` token + the vendored contract types + closed member lists + per-concept
// convention path rules ('ever' reuses the `.ever/` skeleton above) + the vendored `layout:` JSON
// schema (as data; host-side validated). NO fs IO — the recognizer (`LayoutResolver.detect`) lives
// in @ever-zero/kernel (Constitution Principle 8: @ever-zero/core is IO-free).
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
  LayoutScan,
  AgentsMdSplit,
} from "./layout/index.js";
export {
  ProjectLayoutRef,
  LAYOUT_CONVENTIONS,
  LAYOUT_CONCEPTS,
  LAYOUT_LOCATION_SOURCES,
  UNION_CONCEPTS,
  isUnionConcept,
  layoutResolverCapability,
  DOTEVER_ROOT,
  conceptPath,
  conceptDefaultPath,
  inferConvention,
  // U3 — pure precedence/merge/normalize + decision record + the frozen-view assembler.
  applyPrecedence,
  mergeUnion,
  decideConcept,
  bindingEvent,
  assembleProjectLayout,
  normalizeOverride,
  splitAgentsMd,
  assemblyOrder,
  layoutSchema,
  layoutSchemaJson,
} from "./layout/index.js";
