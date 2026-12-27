/**
 * @ever-zero/core · onramp/layout/project-layout.ts — the `ProjectLayout` seam re-point + the PURE
 * `assembleProjectLayout` assembler + the always-on `ProjectLayoutRef` token surface
 * (036-agent-layout-recognition).
 *
 * Role: (1) re-export the vendored `ProjectLayout` / `LayoutBinding` / `LayoutResolution` (and the
 *   rest of the contract surface) and re-point the always-on native `ProjectLayoutRef` token at the
 *   real `ProjectLayout` interface — exactly as `tokens.ts` re-points the 035 `AgentRuntimeRef` at
 *   the real `RuntimeProvider`. `ProjectLayoutRef` is NOT a winner-take-all provider: there is
 *   exactly ONE resolver and no plugin behind it; consumers depend on the token and the resolver
 *   runs once at boot producing a frozen `ProjectLayout`.
 *   (2) the PURE `assembleProjectLayout(scan, overrides)` that runs merge -> precedence -> assembly
 *   over an IN-MEMORY recognition `scan` (the per-concept candidate `Location`s an fs walk found —
 *   the walk itself is the IO-bound recognizer in @ever-zero/kernel) plus the host-parsed `ever.yml`
 *   `layout:` overrides, returning the FROZEN per-concept view. UNION-capable concepts
 *   (skills/knowledge) are merged (`.ever/`-first); every other concept takes the single precedence
 *   winner.
 *
 * CONSUMER BOUNDARIES (CON-002): `ProjectLayout` supplies *locations* to the skills loader, the
 *   memory store/tool, the sub-agent registry, instruction assembly, and the workflow/hook
 *   surfaces (their own features). This seam re-implements NONE of them, names no external runtime,
 *   and generates no code — it feeds them with recognized locations only.
 *
 * NATIVE spec => GENERIC phrasing only (no product names). The token id is the house
 *   `@ever-zero/core:project-layout` convention (NOT the contract's illustrative `ever.layout`); the
 *   cosmetic `ever.layout` mirror lives in `@ever-zero/plugin` for surface-consistency.
 *
 * PURE — no `node:fs` / `node:path`. FR/CON: FR-004/FR-011/FR-014 (per-concept recognition view),
 *   FR-005 (dual/union), FR-006 (additive override map), NFR-002/NFR-003 (deterministic,
 *   side-effect-free), CON-001/CON-002 (additive; never replaces `KernelOptions.root`).
 */

import type {
  ProjectLayout,
  LayoutBinding,
  Concept,
  Convention,
  Location,
  LayoutOverrides,
  LayoutValue,
} from "./types.js";
import { LAYOUT_CONCEPTS, isUnionConcept } from "./concepts.js";
import { conceptPath, inferConvention } from "./conventions.js";
import { applyPrecedence } from "./precedence.js";
import { mergeUnion } from "./merge.js";

export { ProjectLayoutRef } from "../../tokens.js";

export type {
  ProjectLayout,
  LayoutBinding,
  LayoutResolution,
  LayoutResolver,
  DetectResult,
  DetectOptions,
  Convention,
  Concept,
  LocationSource,
  LayoutOverrides,
  LayoutValue,
  Location,
  LayoutEntry,
  LayoutDecision,
  ChosenTier,
  LayoutBindingEvent,
  LayoutResolverCapability,
} from "./types.js";

// ---------------------------------------------------------------------------
// The pure assembly input — an in-memory recognition scan (no fs in core)
// ---------------------------------------------------------------------------

/**
 * The IN-MEMORY result of a read-only recognition walk, handed to the pure assembler. The walk
 * itself lives in @ever-zero/kernel (IO-bound); @ever-zero/core owns only the pure assembly over its output.
 * `candidates` is the per-concept list of `Location`s a convention provided on disk (source
 * `'detected'`); a concept absent from the map has no on-disk candidate.
 */
export interface LayoutScan {
  readonly root: string;
  readonly detected: readonly Convention[];
  readonly candidates: { readonly [K in Concept]?: readonly Location[] };
}

// ---------------------------------------------------------------------------
// Override normalization (data-model §4.1) — PURE
// ---------------------------------------------------------------------------

/** Is `v` the `{ from, path }` explicit-convention override form? */
function isFromPath(v: unknown): v is { readonly from: Convention; readonly path: string } {
  return typeof v === "object" && v !== null && "from" in v && "path" in v;
}

/** Normalize ONE scalar override value (string path | named convention | { from, path }). */
function normalizeScalar(concept: Concept, v: string | { from: Convention; path: string }): Location {
  if (isFromPath(v)) {
    return { convention: v.from, path: v.path, source: "override" };
  }
  // A named convention -> that concept's convention path; else a bare folder path.
  if (v === "ever" || v === "repo-root" || v === "filesystem") {
    const known = conceptPath(v, concept);
    if (known !== undefined) return { convention: v, path: known, source: "override" };
  }
  return { convention: inferConvention(v), path: v, source: "override" };
}

/**
 * Normalize a raw `ever.yml` `LayoutValue` into ordered override `Location`s (data-model §4.1). An
 * ordered list (union; skills/knowledge only) yields >1 location, in the AUTHOR's order; every
 * other form yields exactly one. PURE.
 */
export function normalizeOverride(concept: Concept, value: LayoutValue): readonly Location[] {
  if (Array.isArray(value)) {
    return value.map((v) =>
      normalizeScalar(concept, v as string | { from: Convention; path: string }),
    );
  }
  return [normalizeScalar(concept, value as string | { from: Convention; path: string })];
}

// ---------------------------------------------------------------------------
// The pure assembler
// ---------------------------------------------------------------------------

/** Resolve ONE concept's binding from its candidates + optional override (merge or precedence). */
function bindConcept(
  concept: Concept,
  root: string,
  candidates: readonly Location[],
  override: LayoutValue | undefined,
): LayoutBinding | undefined {
  // An explicit override is authoritative (tier 1): normalize it and bind directly.
  if (override !== undefined) {
    const overrideLocs = normalizeOverride(concept, override);
    if (overrideLocs.length === 0) return undefined;
    return isUnionConcept(concept) && overrideLocs.length > 1
      ? mergeUnion(concept, root, overrideLocs)
      : applyPrecedence(concept, root, overrideLocs);
  }
  // No override: union-capable concepts with >1 present convention merge; else precedence.
  if (isUnionConcept(concept) && candidates.length > 1) {
    return mergeUnion(concept, root, candidates);
  }
  return applyPrecedence(concept, root, candidates);
}

/**
 * Assemble the FROZEN `ProjectLayout` from an in-memory recognition `scan` + the host-parsed
 * `ever.yml` `layout:` overrides. Runs, per concept: override (authoritative) -> union merge
 * (skills/knowledge) -> exclusive precedence. Returns the frozen per-concept view with working
 * `locate()` (ALL bindings) / `resolve()` (the single precedence-chosen binding). PURE +
 * deterministic — same scan + same overrides yields a structurally identical layout.
 */
export function assembleProjectLayout(
  scan: LayoutScan,
  overrides: LayoutOverrides = {},
): ProjectLayout {
  const bindings = new Map<Concept, LayoutBinding>();
  for (const concept of LAYOUT_CONCEPTS) {
    const candidates = scan.candidates[concept] ?? [];
    const binding = bindConcept(concept, scan.root, candidates, overrides[concept]);
    if (binding !== undefined) bindings.set(concept, binding);
  }
  const detected = Object.freeze([...scan.detected]) as readonly Convention[];
  return Object.freeze({
    root: scan.root,
    detected,
    locate(concept: Concept): readonly LayoutBinding[] {
      const b = bindings.get(concept);
      return b === undefined ? [] : Object.freeze([b]);
    },
    resolve(concept: Concept): LayoutBinding | undefined {
      return bindings.get(concept);
    },
  });
}
