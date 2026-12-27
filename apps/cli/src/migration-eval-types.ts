/**
 * migration-eval-types — the migration benchmark's result types (015 FR-017 / FR-020; mirrors
 * `docs/specs/015-migration/contracts/migration.contract.ts` `ContentParityScore` /
 * `LatencyComparison` / `MigrationEvalResult` 1:1). Vendor-free, no value imports.
 *
 * These are the SHIPPED runtime shapes the contract sketches: the per-route content-parity score, the
 * per-route latency comparison, and the corpus roll-up `0 eval --migration` + the `MigrationSummary`
 * carry. Kept in a tiny dependency-free module so the parity scorer, the eval-runner, and the
 * migration orchestrator all reference ONE definition (no drift).
 */

/** A per-route content-parity score: does Ever Zero render the same information/facts (FR-017). */
export interface ContentParityScore {
  readonly route: string;
  /** content diff + coverage, in [0,1] (FR-017). 1.0 = the same facts as the original. */
  readonly score: number;
  /** the scoring method — fixed by the contract. */
  readonly method: "content-diff+coverage";
}

/** A per-route latency comparison against the original framework's SSR (FR-017 / NFR-007). */
export interface LatencyComparison {
  readonly route: string;
  /** cold first-request render cost relative to the original SSR (smaller is better). */
  readonly coldVsOriginSsr: number;
  /** warm subsequent-request cost once cached/promoted relative to origin (Ever Zero should win). */
  readonly warmVsOrigin: number;
}

/** The migration eval's corpus roll-up: one parity + latency pair per route (FR-017 → FR-020). */
export interface MigrationEvalResult {
  readonly routes: readonly {
    readonly route: string;
    readonly parity: ContentParityScore;
    readonly latency: LatencyComparison;
  }[];
}
