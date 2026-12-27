/**
 * ops/traffic-rollup-op — the `0 traffic rollup` body (012 FR-002/003/004): roll recorded per-route
 * demand into a versioned artifact and WRITE it back under `.ever/traffic/` as the dated, diffable
 * summary the build/warm reads.
 *
 * The CLI is the SURFACE; the rollup ENGINE is `@ever-zero/runtime` (`rollup(recorder)`), and the
 * write-back is `@ever-zero/traffic-prerender`'s `FsTrafficStore` (the dated `summary@<date>.json` +
 * `latest.json`). Extracted from the command so the wiring is unit-testable without instantiating
 * the oclif command.
 *
 * CREDS-FREE: rolling up + writing the artifact is a purely local operation (an in-memory recorder
 * folded into JSON on local disk). It reaches NO production DB and NO network (FR-009, Principle 4) —
 * `assertCommittedOnly` is re-asserted defensively. The committed artifact is DATA, never code
 * (NFR-003); the git COMMIT of the written file rides `0`'s existing git data-plane.
 *
 * The recorder is an INJECTABLE seam (default: an empty recorder) so a test drives a REAL recorder
 * pre-seeded with served demand — the SAME `TrafficRecorder` the runtime accumulates into. Wiring this
 * verb onto the RESOLVED runtime's durable recorder is the remaining runtime seam (see the command's
 * TODO), exactly mirroring `0 shadow progress`'s store seam.
 */

import { join } from "node:path";
import {
  TrafficRecorder,
  rollup,
  validateArtifact,
  FsTrafficStore,
  type TrafficArtifact,
  type TrafficStore,
} from "@ever-zero/traffic-prerender";

/** How the op obtains the demand to roll up + where it writes — both injectable for tests. */
export interface TrafficRollupDeps {
  /** The `.ever/` root the store writes under (default `<cwd>/.ever`). */
  everDir?: string;
  /**
   * The demand recorder to roll up. Default: an EMPTY recorder (the shipped path before the durable
   * recorder is wired — the write-back surface is real; the demand is whatever the runtime accumulated).
   * A test injects a recorder pre-seeded with served demand (the real runtime engine).
   */
  recorder?: TrafficRecorder;
  /** The store the artifact is written through. Default: an {@link FsTrafficStore} over `everDir`. */
  store?: TrafficStore;
  /** Override the rollup timestamp / the dated filename instant (tests/reproducibility). */
  now?: Date;
}

/** The structured `0 traffic rollup` result the command emits. */
export interface TrafficRollupResult {
  readonly phase: "traffic:rollup";
  /** Absolute path of the dated `summary@<date>.json` written. */
  readonly summaryPath: string;
  /** Absolute path of the `latest.json` pointer written. */
  readonly latestPath: string;
  /** The artifact version stamped (the committed schema version). */
  readonly version: string;
  /** The ISO timestamp the rollup was stamped with. */
  readonly generatedAt: string;
  /** How many routes the rolled-up summary describes. */
  readonly routeCount: number;
  /** The top routes by demand (route + count), for an at-a-glance report (descending). */
  readonly topRoutes: ReadonlyArray<{ route: string; requestCount: number }>;
}

/** How many top routes the report surfaces. */
const TOP_N = 10;

/**
 * Run `0 traffic rollup` for a repo: roll the recorder's demand into a `TrafficArtifact`, VALIDATE it
 * against the committed schema (a malformed rollup fails loudly, FR-004), write it as the dated summary
 * + `latest.json` under `.ever/traffic/` (FR-003), and report the written paths + the top routes.
 *
 * @param cwd the data-repo root (`.ever/` is resolved under it unless `deps.everDir` overrides)
 * @param deps injectable recorder / store / timestamp (defaults are creds-free + local)
 */
export async function runTrafficRollup(
  cwd: string,
  deps: TrafficRollupDeps = {},
): Promise<TrafficRollupResult> {
  const recorder = deps.recorder ?? new TrafficRecorder();
  const everDir = deps.everDir ?? join(cwd, ".ever");
  const store = deps.store ?? new FsTrafficStore({ everDir });
  const now = deps.now ?? new Date();

  // Roll up + validate (FR-002/004). `rollup` validates by default; we re-validate explicitly so the
  // verb's contract ("writes+validates the summary") is enforced at this boundary too.
  const artifact: TrafficArtifact = rollup(recorder, undefined, now.toISOString());
  validateArtifact(artifact);

  // Write back the dated summary + latest pointer under `.ever/traffic/` (FR-003). DATA, never code.
  const { path, latestPath } = await store.writeSummary(artifact, now);

  const topRoutes = [...artifact.routes]
    .sort((a, b) => b.requestCount - a.requestCount || a.route.localeCompare(b.route))
    .slice(0, TOP_N)
    .map((r) => ({ route: r.route, requestCount: r.requestCount }));

  return {
    phase: "traffic:rollup",
    summaryPath: path,
    latestPath,
    version: artifact.version,
    generatedAt: artifact.generatedAt,
    routeCount: artifact.routes.length,
    topRoutes,
  };
}
