/**
 * @ever-zero/proto-mcp-apps — derive `_meta.ui.permissions` from the component's DECLARED capability needs.
 *
 * Least authority (FR-006, §36 "permissions only where the component needs them"): the permissions
 * array is EMPTY by default and is populated ONLY from capabilities the component declared
 * (`grounding.declaredPermissions`). A permission appears solely because the component asked for it —
 * never speculatively. The host's `Permissions-Policy` denial remains authoritative; declaring a
 * permission here does not assume it is granted (spec edge case).
 *
 * Spec: FR-006, acceptance #3, quickstart §4. Design: §36.
 */

import type { GroundingContext, Permission } from '../types.js';

/** The closed set of capabilities an MCP App may request (research brief; SEP-1865). */
const KNOWN_PERMISSIONS: readonly Permission[] = [
  'camera',
  'microphone',
  'geolocation',
  'clipboard-write',
];
const KNOWN = new Set<Permission>(KNOWN_PERMISSIONS);

/**
 * Return the declared permissions, in the canonical order above, de-duplicated, restricted to the
 * known set. Empty unless the component declared a need (FR-006). Unknown/invalid entries are
 * dropped (least authority — we never widen to a capability the component did not declare).
 */
export function derivePermissions(grounding: GroundingContext): Permission[] {
  const declared = new Set<Permission>();
  for (const p of grounding.declaredPermissions) {
    if (KNOWN.has(p)) declared.add(p);
  }
  // Canonical, deterministic order so the bundle/_meta is byte-reproducible (FR-012).
  return KNOWN_PERMISSIONS.filter((p) => declared.has(p));
}
