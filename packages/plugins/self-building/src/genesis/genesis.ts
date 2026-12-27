/**
 * @ever-zero/plugin-self-building — genesis: seed data → the initial route manifest (§14; FR-001/018).
 *
 * Genesis is the loop's FIRST TURN, not a separate bootstrap mechanism (FR-018): with no traffic
 * and no demand yet, it derives the seed IA from what the seed data implies and commits it to
 * `.ever/` as the initial route manifest (DATA, not code — Principle 1). Steady-state synthesis is
 * the same loop once the site serves; genesis is just the no-demand entry point.
 */

import type { RouteManifest, SeedData } from '../contracts.js';
import { deriveSeedIA, type SeedIaOptions } from './seed-ia.js';

export interface GenesisOptions {
  /** The version stamp for the genesis manifest (defaults to wall-clock ISO-8601). */
  version?: string;
  now?: () => Date;
  /**
   * Optional kit/island overrides for the derived IA (see {@link SeedIaOptions}). OPTIONAL with
   * current-behavior defaults so existing callers are unaffected; lets a host pick a kit/island
   * vocabulary without forking the derivation.
   */
  ia?: SeedIaOptions;
}

/**
 * Run genesis: derive the seed IA and return the initial route manifest. Pure over its inputs; the
 * caller commits the manifest to `.ever/routes/` (a reviewable data diff). Eager-on-bootstrap.
 *
 * @param seed    the minimal seed data genesis derives the IA from
 * @param options version/clock + optional IA kit/island overrides
 */
export function runGenesis(seed: SeedData, options: GenesisOptions = {}): RouteManifest {
  const now = options.now ?? (() => new Date());
  return {
    version: options.version ?? now().toISOString(),
    routes: deriveSeedIA(seed, options.ia),
  };
}
