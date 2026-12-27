/**
 * package-name — resolve a short extension/plugin name to its REAL package name.
 *
 * `0 add ui` / `0 remove ui` both speak the friendly short name (`ui`, `mcp`, `rest`, `auth`);
 * the wired ever.yml entry + the oclif plugin manager speak the full package name. Both verbs MUST
 * agree on this mapping so `0 remove` cleanly reverses `0 add` (§70.4); keeping the rule in ONE
 * place removes the prior duplication and the risk of the two verbs drifting apart.
 *
 * Resolution is now catalog-first (027-agentic-primitives, FR-018/FR-019; residual 034/catalog).
 * The friendly verb name and the published package name DO NOT line up by a single prefix rule —
 * e.g. `ui` → `@ever-zero/plugin-ui`, `mcp` → `@ever-zero/proto-mcp`, `rest` → `@ever-zero/proto-rest`,
 * `ai-sdk` → `@ever-zero/provider-ai-sdk`. So a bare short name is resolved through the single source of
 * truth in `@ever-zero/catalog` ({@link resolveCatalogPackage}) FIRST, which returns the REAL `@ever-zero/*`
 * package for a curated alias. Only when the catalog does NOT own the name do we fall back to the
 * conventional community plugin name `ever-plugin-<name>` (e.g. an unpublished third-party plugin).
 *
 * The mapping stays conservative — a name that is ALREADY a full package reference is passed
 * through untouched (the catalog returns these unchanged too, so the two layers agree):
 *   - a scoped package (`@scope/pkg`),
 *   - a path-bearing name (`owner/pkg`),
 *   - anything already prefixed `ever-` (e.g. `ever-plugin-ui`, `ever-provider-ai-sdk`).
 * Otherwise: catalog alias → real `@ever-zero/*` package; unknown bare name → `ever-plugin-<name>`.
 */

import { resolveCatalogPackage } from "@ever-zero/catalog";

/**
 * The conventional prefix applied to a bare short name the catalog does NOT own (e.g. an unknown
 * community plugin `foo` → `ever-plugin-foo`). Curated names resolve to their real `@ever-zero/*`
 * package via the catalog before this fallback is reached.
 */
export const PLUGIN_PACKAGE_PREFIX = "ever-plugin-";

/**
 * Map a short extension name to its REAL package name, catalog-first.
 *
 * Resolution order:
 *   1. An already-qualified reference (scoped `@scope/pkg`, path-bearing `owner/pkg`, or
 *      `ever-`-prefixed) passes through unchanged — a real reference is never re-mapped. (The
 *      catalog applies this same pass-through, so the result is identical whichever layer sees it.)
 *   2. A curated catalog alias (`ui`, `mcp`, `rest`, `ai-sdk`, `github`, `self-building`, …) maps
 *      to its REAL published `@ever-zero/*` package via {@link resolveCatalogPackage}.
 *   3. Otherwise (a name the catalog does not own) → the conventional community plugin name
 *      `ever-plugin-<name>`. This preserves the prior behavior for every name the catalog does not
 *      claim, so the change is purely additive.
 *
 * A bare FIRST-PARTY FAMILY name (`plugin-<x>`, `sandbox-<x>`, `proto-<x>`, …) is a real `@ever-zero/*`
 * package the user spelled WITHOUT the scope; the catalog normalizes it to the scoped form rather than
 * letting this fall through to the community `ever-plugin-<name>` fallback (which would DOUBLE-PREFIX a
 * name already starting `plugin-` into `ever-plugin-plugin-…`). Only a name with no known first-party
 * family prefix falls back to the community convention.
 *
 * @example resolvePluginPackage("ui")               // "@ever-zero/plugin-ui" (catalog-resolved)
 * @example resolvePluginPackage("mcp")              // "@ever-zero/proto-mcp" (catalog-resolved)
 * @example resolvePluginPackage("rest")             // "@ever-zero/proto-rest" (catalog-resolved)
 * @example resolvePluginPackage("plugin-sandbox-agentos") // "@ever-zero/plugin-sandbox-agentos" (family-normalized)
 * @example resolvePluginPackage("agentos")          // "@ever-zero/plugin-sandbox-agentos" (catalog alias)
 * @example resolvePluginPackage("foo")              // "ever-plugin-foo" (community fallback)
 * @example resolvePluginPackage("ever-plugin-ui")   // "ever-plugin-ui" (unchanged)
 * @example resolvePluginPackage("@acme/ever-thing") // "@acme/ever-thing" (unchanged)
 */
export function resolvePluginPackage(name: string): string {
  const trimmed = name.trim();
  // Catalog-first: returns an already-qualified reference unchanged, a curated alias's REAL
  // `@ever-zero/*` package, or `undefined` for a name it does not own.
  const catalogPackage = resolveCatalogPackage(trimmed);
  if (catalogPackage !== undefined) {
    return catalogPackage;
  }
  // Unknown bare name → the conventional community plugin convention.
  return `${PLUGIN_PACKAGE_PREFIX}${trimmed}`;
}
