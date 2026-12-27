/**
 * @ever-zero/llms-txt — the typed READ-VIEW over the one Standard-Schema data definition.
 *
 * The plugin reads (never mutates) the `DataDefinition` to learn which collections exist, so the
 * concise index lists exactly the declared collections even when a collection has no authored
 * landing-page fact (FR-001, FR-006). A surface MUST reject a request for a collection the
 * definition does not describe (data-model §1 validation rule, FR-013) — `hasCollection` is the
 * predicate the contribution uses for that.
 *
 * Pure, side-effect-free helpers — no I/O, no validator import (only the `StandardSchemaV1` type).
 *
 * TODO(M1): when `@ever-zero/proto-shared` lands, this typed view migrates there (plan Project
 * Structure: `proto-shared/src/data-definition.ts` — "the typed view … the plugins read",
 * NFR-001). The signatures here are stable so the move is a re-export.
 */

import type { CollectionDef, DataDefinition, FieldDef } from './types.js';

/** True iff the definition describes a collection by this name (FR-013 reject-unknown guard). */
export function hasCollection(def: DataDefinition, name: string): boolean {
  return def.collections.some((c) => c.name === name);
}

/** The collection by name, or `undefined` if the definition does not describe it. */
export function getCollection(
  def: DataDefinition,
  name: string,
): CollectionDef | undefined {
  return def.collections.find((c) => c.name === name);
}

/** The declared collection names, in declaration order (drives concise-index Collections, FR-006). */
export function collectionNames(def: DataDefinition): string[] {
  return def.collections.map((c) => c.name);
}

/** The filterable fields of a collection (eligible as query/arg/filter) — empty if unknown. */
export function filterableFields(
  def: DataDefinition,
  collection: string,
): FieldDef[] {
  return getCollection(def, collection)?.fields.filter((f) => f.filterable) ?? [];
}

/**
 * The stable, crawlable landing route for a declared collection (NFR-006). Convention: a
 * collection `jobs` lands at `/jobs`. Kept here (not inlined) so every surface derives the same
 * URL for the same collection — the load-bearing "stable URL" invariant (Principle 11).
 */
export function collectionRoute(name: string): string {
  return `/${name}`;
}

/**
 * Title-case a collection (or page) name for a synthesized entry: split on `-`/`_`/whitespace,
 * capitalize each word, and join with a space (e.g. `case-studies` -> `Case Studies`).
 *
 * Centralized here (not inlined) so the schema-derived content source AND the index generator
 * synthesize byte-identical titles for the same name — a mechanical function of declared facts
 * only, never a model assertion (§5, NFR-005, DRY).
 */
export function titleCaseName(name: string): string {
  return name
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}
