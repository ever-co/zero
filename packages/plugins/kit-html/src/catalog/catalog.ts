/**
 * Catalog types: the closed, typed set of components + actions a kit author declares (FR-001).
 *
 * Feature 004-render-ir. The contract for what the model may EVER show. Each `ComponentDef.props`
 * is a Standard Schema (Zod by default, kept swappable — Appendix L.3 Table 36). Shapes mirror
 * docs/specs/004-render-ir/contracts/render-engine.contract.ts and data-model.md.
 *
 * Validator-agnostic by construction: we type prop/action schemas as `StandardSchema` (the
 * interface @ever-zero/core vendors), NOT as `z.ZodType`, so a catalog authored with any
 * Standard-Schema validator validates the same way (Constitution P3).
 */

import type { StandardSchema } from "@ever-zero/core";

/** Accessibility contract enforceable at the catalog level (NFR-004). Shape kept minimal for MVP. */
export interface A11yContract {
  /** Required ARIA role for the rendered element, if any. */
  readonly role?: string;
  /** Prop names whose values MUST be non-empty for an accessible render (e.g. `alt`, `label`). */
  readonly requiredLabels?: readonly string[];
}

/** One permitted component: a name, a typed prop schema, and optional interactivity/slots. */
export interface ComponentDef {
  readonly name: string;
  /** Typed prop schema — Zod via Standard Schema (Appendix L.3 Table 36). */
  readonly props: StandardSchema<unknown>;
  /** May carry interactivity marks (FR-011). */
  readonly interactive?: boolean;
  /** Accessibility enforceable at the catalog level (NFR-004). */
  readonly a11y?: A11yContract;
  /** Permitted child slot regions. */
  readonly slots?: readonly string[];
}

/** One permitted action: a name and a typed input payload schema. */
export interface ActionDef {
  readonly name: string;
  readonly input: StandardSchema<unknown>;
}

/**
 * The constraint derived from the catalog (`catalog.prompt()` output): bounds generation to
 * exactly the catalog's components + typed props, nothing outside it (FR-002, NFR-001).
 */
export interface GenerationGuardrail {
  /** Prompt fragment enumerating exactly the permitted components and their typed props. */
  readonly text: string;
  readonly catalogVersion: string;
}

/** The closed, typed component/action set + the guardrail derivation (FR-001/FR-002). */
export interface Catalog {
  readonly id: string;
  readonly version: string;
  readonly components: Record<string, ComponentDef>;
  readonly actions: Record<string, ActionDef>;
  /** Derives the generation guardrail (FR-002). */
  prompt(): GenerationGuardrail;
}

/** The author-facing spec passed to {@link defineCatalog} (`actions` optional). */
export interface CatalogSpec {
  readonly id: string;
  readonly version: string;
  readonly components: Record<string, ComponentDef>;
  readonly actions?: Record<string, ActionDef>;
}

/**
 * Look up a component by name using an OWN-property check, so an inherited Object key
 * (`"constructor"`, `"toString"`, `"__proto__"`) can never resolve to a prototype member and slip
 * past membership. Returns the {@link ComponentDef} or `undefined` (genuinely off-catalog).
 *
 * `defineCatalog` already builds null-prototype maps, so this is belt-and-suspenders for catalogs
 * assembled by hand; either way membership is decided only by the catalog's own declared entries.
 */
export function getComponentDef(
  catalog: Catalog,
  name: string,
): ComponentDef | undefined {
  return Object.prototype.hasOwnProperty.call(catalog.components, name)
    ? catalog.components[name]
    : undefined;
}

/** True iff `name` is a declared (own) component of `catalog` (off-catalog ⇒ false). */
export function isOnCatalog(catalog: Catalog, name: string): boolean {
  return Object.prototype.hasOwnProperty.call(catalog.components, name);
}
