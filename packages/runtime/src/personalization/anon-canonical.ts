/**
 * The crawler/anon canonical-render rule + the per-class namespace (032, §10 / §56, FR-009/FR-010).
 *
 * Audience `crawler` (and the anonymous human by default) MUST resolve to the SHARED, indexable
 * canonical render — a crawler MUST NOT receive or trigger a personalized variant (FR-010,
 * Principle 11). Personalized renders live under a per-visitor-class namespace (`class:<id>`); a
 * personalized entry is NEVER written to the shared layer (FR-009). The class id is derived from the
 * coarse `VisitorClass` only — never from identity (FR-008). This rule is enforced at request
 * normalization, BEFORE any class-keyed lookup (crawler-leakage mitigation).
 *
 * Grounding: §10 (shared-vs-per-user), §56, Principle 11, FR-008/009/010, NFR-002.
 */

import { ANON_ROLE } from './cohort-policy.js';
import { visitorClassId } from './derive-class.js';
import type { Audience, VisitorClass } from '../types.js';

/** Audiences that always resolve to the shared canonical render (indexable baseline). */
const CANONICAL_AUDIENCES: ReadonlySet<Audience> = new Set<Audience>(['crawler']);

/**
 * Whether this request resolves to the SHARED canonical render: a crawler always, and an
 * anonymous human (no session) by default (FR-010). A crawler must never receive a personalized
 * variant — checked here before any class-keyed lookup (NFR-002).
 */
export function isCanonical(audience: Audience, hasSession: boolean): boolean {
  if (CANONICAL_AUDIENCES.has(audience)) return true;
  return !hasSession; // anonymous human → shared canonical (FR-010)
}

/**
 * The cache namespace for a render: `shared` for the canonical (crawler/anon) baseline, else a
 * per-class namespace `class:<id>`. A personalized render is NEVER written to `shared` (FR-009); the
 * class id is derived from the coarse class only (FR-008).
 */
export function namespaceFor(
  audience: Audience,
  visitorClass: VisitorClass,
  hasSession: boolean,
): 'shared' | `class:${string}` {
  if (isCanonical(audience, hasSession)) return 'shared';
  // a session whose class is still anon collapses to the shared baseline (no per-person variant).
  if (!visitorClass.role || visitorClass.role === ANON_ROLE) return 'shared';
  return `class:${visitorClassId(visitorClass)}`;
}

/** The canonical (anon) class a crawler/anon request renders under (the indexable baseline). */
export function canonicalClass(locale: string): VisitorClass {
  return { locale, role: ANON_ROLE };
}
