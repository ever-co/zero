/**
 * The versioned route manifest (§11): the authoritative set of valid routes.
 *
 * Routes are concrete ("/about", "/jobs") or parameterized ("/jobs/:id"); parameterized routes
 * resolve their params against the data repo. An emitted link is only legal if it matches a
 * manifest route (integrity.ts). Following a resolved link runs the SAME pipeline — it is just
 * another RenderRequest (FR-020, §11).
 *
 * Grounding: §11 ("A route manifest"), FR-019, FR-020, FR-030 (pre-generation seam). Nothing invented.
 */

import type { RouteEntry, RouteManifest } from "../types.js";

/** Regex metacharacters that must be escaped before a route pattern becomes a matcher. */
const REGEX_META = /[.*+?^${}()|[\]\\]/g;

/** A `:param` path segment (e.g. `:id`, `:slug_2`). */
const PARAM_SEGMENT = /:[A-Za-z0-9_]+/g;

/** True if a pattern contains at least one `:param` segment (i.e. is parameterized). */
function isParameterizedPattern(pattern: string): boolean {
  PARAM_SEGMENT.lastIndex = 0;
  return PARAM_SEGMENT.test(pattern);
}

/** Compile a route pattern into a matcher (concrete equality or `:param` segment matching). */
function compile(pattern: string): RegExp {
  // Escape regex metachars, then turn ":param" segments into "[^/]+".
  const escaped = pattern.replace(REGEX_META, "\\$&");
  const withParams = escaped.replace(PARAM_SEGMENT, "[^/]+");
  return new RegExp(`^${withParams}$`);
}

/** A resolver over a versioned manifest: tells whether a candidate path is a valid route. */
export class ManifestResolver {
  /** Every route compiled to a matcher, in declaration order (declaration order = precedence). */
  private readonly compiled: { entry: RouteEntry; match: RegExp }[];
  /**
   * Concrete patterns whose exact string is the FIRST-declared match for itself — i.e. no
   * earlier-declared pattern (parameterized or otherwise) also matches that exact path. For these,
   * an exact lookup is provably identical to the ordered scan, so it is a safe O(1) fast-path that
   * cannot change precedence. Ambiguous concrete patterns are intentionally excluded and fall back
   * to the ordered scan.
   */
  private readonly unambiguousConcrete: ReadonlyMap<string, RouteEntry>;

  constructor(private readonly manifest: RouteManifest) {
    const compiled = manifest.routes.map((entry) => ({ entry, match: compile(entry.pattern) }));
    this.compiled = compiled;

    const unambiguousConcrete = new Map<string, RouteEntry>();
    for (let i = 0; i < compiled.length; i++) {
      const item = compiled[i];
      if (!item) continue;
      const { entry } = item;
      // A concrete pattern has no `:param` segment (trust the flag, but detect a mis-declared one).
      const parameterized = entry.parameterized || isParameterizedPattern(entry.pattern);
      if (parameterized) continue;
      if (unambiguousConcrete.has(entry.pattern)) continue;
      // Safe to fast-path iff THIS entry is the first declared pattern that matches its own string.
      const firstMatch = compiled.find((c) => c.match.test(entry.pattern))?.entry;
      if (firstMatch === entry) unambiguousConcrete.set(entry.pattern, entry);
    }
    this.unambiguousConcrete = unambiguousConcrete;
  }

  /** The manifest version (a cache-key-adjacent identity; bumped when routes change, §11). */
  get version(): string {
    return this.manifest.version;
  }

  /** True if `path` matches a concrete or parameterized route in the manifest. */
  resolves(path: string): boolean {
    return this.match(path) !== undefined;
  }

  /**
   * The matching route entry for a path, or undefined. Declaration order governs precedence when
   * multiple patterns match (preserving the prior `.find` semantics). An unambiguous concrete
   * pattern is served from the O(1) index; everything else falls through to the ordered scan.
   */
  match(path: string): RouteEntry | undefined {
    const clean = stripQuery(path);
    const exact = this.unambiguousConcrete.get(clean);
    if (exact) return exact;
    return this.compiled.find((c) => c.match.test(clean))?.entry;
  }

  /**
   * Speculative pre-generation eligibility seam (§11, FR-030): is `nextRoute` a manifest-valid route
   * that may be generated ahead of dwell time? Returns `{ eligible, route }` where `route` is the
   * query/hash-stripped path. The {@link import('./pre-generate.js').SpeculativePreGenerator} consults
   * this for every candidate next link a hot route emitted, and the runtime wires that pre-generator
   * onto the `request:served` demand signal when `config.speculation.enabled` is set — so this seam IS
   * consulted on the live serve path (off the hot path, fire-and-forget) for opted-in deployments.
   *
   * §11 describes the hover/viewport/traffic-pattern triggers; the wired loop uses the traffic-pattern
   * trigger (a route crossing its demand threshold). Speculation is opt-in (default off), so when a
   * deployment has not enabled it this seam is simply never called — the prior behaviour.
   */
  preGenerate(nextRoute: string): { eligible: boolean; route: string } {
    return { eligible: this.resolves(nextRoute), route: stripQuery(nextRoute) };
  }
}

/** Strip a query string + hash for matching — params are matched on the path only. */
function stripQuery(path: string): string {
  const q = path.indexOf("?");
  const h = path.indexOf("#");
  let end = path.length;
  if (q >= 0) end = Math.min(end, q);
  if (h >= 0) end = Math.min(end, h);
  return path.slice(0, end);
}
