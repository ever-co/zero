/**
 * @ever-zero/core · onramp/layout/concepts.ts — the closed member lists for the layout-recognition
 * enumerations + the resolver's least-privilege capability value (036-agent-layout-recognition).
 *
 * NATIVE spec => GENERIC phrasing only. These member-list constants mirror the vendored
 * `Concept` / `Convention` / `LocationSource` types in `./types.ts` (the spec copy is
 * authoritative) so both the kernel recognizer and host validators iterate the SAME closed sets.
 *
 * PURE — no `node:fs` / `node:path`; pure const arrays + a frozen capability literal.
 */

import type { Concept, Convention, LocationSource, LayoutResolverCapability } from "./types.js";

/**
 * The recognized conventions, in selection/precedence order (generic native names). `ever` is the
 * default + never plugin-gated; `repo-root` is never plugin-gated; `filesystem` (`agent/`) is
 * recognized ONLY when a runtime plugin is enabled (OSS-only default).
 */
export const LAYOUT_CONVENTIONS = ["ever", "repo-root", "filesystem"] as const satisfies readonly Convention[];

/**
 * The closed set of concepts the resolver binds (data-model §2.2). The first eight are the core
 * `ever.yml` `layout:` keys; `channels`/`schedules` are bound for runtime interplay (v2).
 */
export const LAYOUT_CONCEPTS = [
  "instructions",
  "memory",
  "skills",
  "tools",
  "agents",
  "hooks",
  "workflows",
  "knowledge",
  "channels",
  "schedules",
] as const satisfies readonly Concept[];

/** The closed set of precedence tiers a binding's `source` can take (data-model §2.3). */
export const LAYOUT_LOCATION_SOURCES = [
  "config",
  "dotever",
  "detected",
  "default",
] as const satisfies readonly LocationSource[];

/** Concepts whose override value may be an ordered list (additive UNION). All others are exclusive. */
export const UNION_CONCEPTS = ["skills", "knowledge"] as const satisfies readonly Concept[];

/** Is `concept` union-capable (an ordered list reads every folder)? */
export function isUnionConcept(concept: Concept): boolean {
  return (UNION_CONCEPTS as readonly Concept[]).includes(concept);
}

/**
 * The resolver's declared capability — the same shape every plugin uses under P9, and the
 * strictest posture in the system: read-only over the root, no writes, no network, no secrets. It
 * is the one component that reads the ENTIRE repo root on every boot.
 */
export const layoutResolverCapability: LayoutResolverCapability = {
  filesystem: { read: ["<root>/**"], write: [] },
  network: [],
  secrets: [],
};
