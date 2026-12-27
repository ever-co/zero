/**
 * Traffic rollup (§8.1, FR-014): roll per-route demand into a versioned, diffable TrafficArtifact.
 *
 * The artifact is written back to the data repo under `.ever/traffic/` ON A SCHEDULE. It is
 * FACTS/STATE (the demand signal), never code (Constitution Principle 1); the prebaker reads ONLY
 * this committed artifact + committed data (FR-015, FR-016, NFR-007). It MUST validate against
 * `contracts/traffic-artifact.schema.json` and be diffable/reproducible.
 *
 * This module produces the artifact OBJECT; writing it through the GitProvider is the kernel's job
 * (the runtime persists no private DB — plan Technical Context). The schema VALIDATOR is wired as a
 * Zod mirror of the JSON Schema so a malformed rollup fails loudly.
 *
 * Grounding: §8.1, FR-013/014/015/016, NFR-007, Constitution P1. Nothing invented.
 */

import { z } from "zod";
import type { RouteDemand, TrafficArtifact } from "../types.js";
import type { PromotionEngine } from "../tiers/promote.js";
import type { TrafficRecorder } from "./record.js";

/** The artifact schema version this rollup emits. Bumped when the artifact shape changes (§8.1). */
export const TRAFFIC_ARTIFACT_VERSION = "1";

/** Per-route demand row schema — shared by the artifact schema (DRY) and exported for reuse. */
export const RouteDemandSchema = z.object({
  route: z.string(),
  requestCount: z.number().int().min(0),
  lastSeen: z.string(),
  tierHits: z
    .object({
      0: z.number().int().min(0).optional(),
      1: z.number().int().min(0).optional(),
      2: z.number().int().min(0).optional(),
      3: z.number().int().min(0).optional(),
    })
    .strict(),
  generationCostMs: z.number().min(0),
  generationCostUsd: z.number().min(0).optional(),
  prebakeCandidate: z.boolean().optional(),
});

/**
 * A Zod mirror of contracts/traffic-artifact.schema.json — so the produced artifact is
 * validator-checkable in-process and round-trips against the committed JSON Schema.
 */
export const TrafficArtifactSchema = z.object({
  version: z.string(),
  generatedAt: z.string(), // ISO 8601 date-time
  routes: z.array(RouteDemandSchema),
});

/**
 * A STRICTER artifact schema that additionally requires `generatedAt`/`lastSeen` to be valid ISO
 * 8601 date-times. OPT-IN only — {@link rollup} and {@link validateArtifact} use the permissive
 * {@link TrafficArtifactSchema} (prior behavior). Pass it to {@link safeValidateArtifact} when you
 * want a strict round-trip check (e.g. validating an artifact read back from disk).
 */
export const StrictTrafficArtifactSchema = TrafficArtifactSchema.extend({
  generatedAt: z.string().datetime({ offset: true }),
  routes: z.array(RouteDemandSchema.extend({ lastSeen: z.string().datetime({ offset: true }) })),
});

/** Options for {@link rollup} (all optional; defaults reproduce the prior behavior exactly). */
export interface RollupOptions {
  /**
   * The artifact `version` to stamp. Defaults to {@link TRAFFIC_ARTIFACT_VERSION} (prior behavior).
   */
  version?: string;
  /**
   * A custom comparator for ordering routes. Defaults to ascending route-path `localeCompare` — the
   * prior stable/diffable order (§8.1). Supplying a non-stable comparator forfeits diffability.
   */
  compare?: (a: RouteDemand, b: RouteDemand) => number;
  /**
   * When `false`, skip the in-process schema validation. Defaults to `true` (prior behavior —
   * a malformed rollup fails loudly, FR-014). Only disable for a measured hot path you trust.
   */
  validate?: boolean;
}

/** The default stable, diffable route order: ascending by route path (§8.1). */
function defaultRouteCompare(a: RouteDemand, b: RouteDemand): number {
  return a.route.localeCompare(b.route);
}

/**
 * Roll the recorder's current demand into a TrafficArtifact. The promotion engine (if supplied)
 * stamps `prebakeCandidate` on stable high-traffic routes (FR-013). Routes are sorted by route
 * path so the artifact is STABLE/DIFFABLE across rollups (§8.1).
 *
 * @param recorder the per-route demand accumulator
 * @param promotion optional: stamps prebake candidates (the 2→0 decision)
 * @param now override the generatedAt timestamp (tests/reproducibility)
 * @param options optional rollup tuning (version / comparator / validate) — defaults to prior behavior
 */
export function rollup(
  recorder: TrafficRecorder,
  promotion?: PromotionEngine,
  now: string = new Date().toISOString(),
  options: RollupOptions = {},
): TrafficArtifact {
  if (recorder == null || typeof recorder.snapshot !== "function") {
    throw new TypeError("rollup: `recorder` must be a TrafficRecorder with a snapshot() method");
  }

  const routes: RouteDemand[] = recorder.snapshot().map((d) => {
    const candidate = d.prebakeCandidate || (promotion?.isPrebakeCandidate(d.route) ?? false);
    return { ...d, prebakeCandidate: candidate };
  });

  // Stable order → a diffable artifact (§8.1).
  routes.sort(options.compare ?? defaultRouteCompare);

  const artifact: TrafficArtifact = {
    version: options.version ?? TRAFFIC_ARTIFACT_VERSION,
    generatedAt: now,
    routes,
  };

  // Fail loudly if the rollup does not match the committed schema (FR-014).
  if (options.validate !== false) validateArtifact(artifact);
  return artifact;
}

/** Validate an artifact against the schema; throws on a malformed rollup (FR-014). */
export function validateArtifact(artifact: TrafficArtifact): TrafficArtifact {
  return TrafficArtifactSchema.parse(artifact) as TrafficArtifact;
}

/**
 * Non-throwing validation: returns a discriminated result instead of throwing, so a caller reading a
 * possibly-corrupt artifact from disk can branch rather than try/catch. Uses {@link TrafficArtifactSchema}
 * by default; pass {@link StrictTrafficArtifactSchema} (or any compatible schema) for a strict check.
 *
 * @param artifact the value to validate (may be unknown — e.g. JSON-parsed file contents)
 * @param schema the schema to validate against (defaults to the permissive artifact schema)
 */
export function safeValidateArtifact(
  artifact: unknown,
  schema: z.ZodTypeAny = TrafficArtifactSchema,
): { ok: true; artifact: TrafficArtifact } | { ok: false; error: z.ZodError } {
  const result = schema.safeParse(artifact);
  return result.success
    ? { ok: true, artifact: result.data as TrafficArtifact }
    : { ok: false, error: result.error };
}
