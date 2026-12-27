/**
 * How a served answer was degraded (050 FR-028) — the ONE place the runtime decides the kinds the
 * `x-ever-degraded` response header lists, the cached plan remembers and the structural trace
 * carries (`ever.degraded`), so a log producer can stamp `LogEntry.degradation`.
 *
 * Kinds, in a fixed order: anything already accumulated on the context (`offline-agent` from
 * generate, or the kinds a CACHED plan carried on a hit), then the validate outcome
 * (`safe-template`, `claims-stripped` — §13, FR-009/FR-010) and the Tier-3 heal fallback
 * (`heal-fallback`, 029 §9.3). De-duplicated; empty for a clean render (so a clean response carries
 * no header, byte-identical to before).
 */

import type { PipelineContext } from "./context.js";

/** A degradation kind is a short lowercase token — anything else (from a cache or an agent) is ignored. */
const KIND_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** The valid kinds in an unknown value (an array of kind strings), else none. Never throws. */
function kindsIn(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((k): k is string => typeof k === "string" && KIND_RE.test(k)) : [];
}

/** The degradation kinds a context went through (see the module doc). Pure; never throws. */
export function degradationKinds(ctx: PipelineContext): string[] {
  // A CACHED plan carries the kinds persist stamped on it; a freshly generated plan never does
  // (generate strips any agent-supplied `degradation`), and either way only valid kinds are read.
  const kinds: string[] = [...kindsIn(ctx.degradation), ...(ctx.hit ? kindsIn(ctx.plan?.degradation) : [])];
  if (ctx.validation?.action === "fallback-template") kinds.push("safe-template");
  if ((ctx.validation?.strippedClaims?.length ?? 0) > 0) kinds.push("claims-stripped");
  if ((ctx.heal as { kind?: string } | undefined)?.kind === "fallback") kinds.push("heal-fallback");
  return [...new Set(kinds)];
}
