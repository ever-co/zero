/**
 * ops/build-op — the `0 build` body: the deterministic plan PLUS the REAL local Nitro bake seam
 * (re-audit gap #3, §76.5, FR-006). Extracted from `commands/build.ts` so the bake wiring is unit-
 * testable without instantiating the oclif command.
 *
 * `0 build` snapshots the data repo into deployable artifacts. The no-infra half (`buildOpPlan`)
 * reads the repo + ever.yml and emits the deterministic build PLAN (routes, target, model, env refs,
 * existing render). The LIVE half — producing a deployable bundle ON DISK — runs through the bake
 * seam (`@ever-zero/deploy-node`'s real Nitro `bakeNitroBundle` when installed; a dependency-free local
 * bake otherwise) so `0 build` actually produces a `baked: true` artifact creds-free.
 */

import { lstat, readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import {
  FsTrafficStore,
  selectPrebakeTargetsWithPolicy,
  safeParseTrafficConfig,
  type HeadPolicy,
  type TrafficStore,
} from "@ever-zero/traffic-prerender";
import type { Environment } from "./contracts.js";
import { buildOpPlan, type OpPlan, type PlannedRoute } from "./plan.js";
import {
  artifactFromPlan,
  bakeArtifact,
  bakeLocalBundle,
  type BakeFn,
  type BakeSeamOptions,
  type BakedArtifact,
} from "./bake-seam.js";
import { registerBuild } from "./artifact.js";
import { bakeSurfaceBodies } from "./serve-surfaces.js";
import { escapeHtml, markdownToInertHtml } from "../inert-markdown.js";

/** Lower authored pages locally. Collection records, data files and metadata are not page text. */
async function markdownHeads(cwd: string, routes: readonly PlannedRoute[]): Promise<Map<string, string>> {
  const pages = new Map<string, string>();
  const root = await realpath(cwd);
  for (const { route, source, dir } of routes) {
    if ((dir !== "content" && dir !== "pages") || !/\.md$/i.test(source)) continue;
    const file = join(root, dir, source);
    // The scan also sees links with a Markdown extension. Only bake regular files in this tree.
    if (!(await lstat(file)).isFile() || (await realpath(file)) !== file) continue;
    const text = (await readFile(file, "utf8")).replace(/^\uFEFF/, "");
    // Structured documents need their own renderer. Never send their front matter to the page.
    if (/^\s*(?:---|\+\+\+)[ \t]*(?:\r?\n|$)/.test(text)) continue;
    const title = /^# (.+)$/m.exec(text)?.[1]?.trim() || route;
    pages.set(
      route,
      '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
        '<meta name="viewport" content="width=device-width, initial-scale=1">' +
        `<title>${escapeHtml(title)}</title></head><body data-route="${escapeHtml(route)}">` +
        `<main>${markdownToInertHtml(text)}</main></body></html>`,
    );
  }
  return pages;
}

/** The committed-traffic prebake phase outcome surfaced on the build result (FR-005/006). */
export interface PrebakePhase {
  /** TRUE when a committed `.ever/traffic/latest.json` was read + ranked (FR-005). */
  readonly fromCommittedTraffic: boolean;
  /** The ranked head routes baked into Tier-0 (descending demand; FR-006). */
  readonly prebakedRoutes: readonly string[];
  /** Fraction of recorded demand the baked head covers, 0..1 (for the `0 deploy` coverage line). */
  readonly coverage: number;
  /** The deterministic key proving the head is reproducible from the committed repo (FR-010). */
  readonly reproducibleKey: string;
  /** When the head is empty, the honest reason (no committed summary, or it was corrupt — D4). */
  readonly reason?: string;
}

/** Options for a build run (the bake is injectable so tests drive a real on-disk bake). */
export interface BuildOpOptions extends BakeSeamOptions {
  /** Skip the live bake and emit the plan only (e.g. `0 build --no-bake`). Default: bake. */
  readonly bake?: boolean;
  /**
   * Force the dependency-free LOCAL bake (a standalone web-standard `fetch` bundle) instead of the
   * default chain that prefers `@ever-zero/deploy-node`'s Nitro bake when installed. ADDITIVE — when
   * omitted the default chain is used. Lets an operator (or a test) deterministically produce the
   * creds-free standalone bundle even when the heavy Nitro toolchain is resolvable (`0 build
   * --local-bake` / `EVER_BAKE_LOCAL=1`).
   */
  readonly localBake?: boolean;
  /** Override the bake seam chain (tests inject a real on-disk bake). Wins over `localBake`. */
  readonly bakers?: readonly BakeFn[];
  /** The `.ever/` root the committed traffic summary is read from (default `<cwd>/.ever`). */
  readonly everDir?: string;
  /** Override the traffic store the prebake phase reads `latest.json` from (tests inject a fake). */
  readonly trafficStore?: TrafficStore;
  /** The head-bounding policy for the ranked prebake (default: the runtime's fixed top-20). */
  readonly headPolicy?: Partial<HeadPolicy>;
}

/** The structured `0 build` result: the deterministic plan + the bake outcome. */
export interface BuildOpResult {
  readonly phase: "build";
  readonly env: Environment;
  readonly outputDir: string;
  readonly routes: OpPlan["routes"];
  readonly routeCount: number;
  readonly target: string | null;
  readonly model: string | null;
  readonly env_refs: OpPlan["env"];
  readonly existingRender: OpPlan["existingRender"];
  /** TRUE once a real deployable bundle was produced on disk by the bake seam (FR-006). */
  readonly baked: boolean;
  /** The produced bundle (path/bytes/preset) when `baked` — a file that EXISTS on disk. */
  readonly bundle?: BakedArtifact;
  /** When NOT baked, the honest machine-readable reason (e.g. the bake seam was unavailable). */
  readonly bakeReason?: string;
  /** The committed-traffic prebake phase: the ranked head baked into Tier-0 + its coverage (FR-005/006). */
  readonly prebake: PrebakePhase;
}

/**
 * Derive the operator-configured head-bounding policy from the `ever.yml` `traffic:` block (FR-012/
 * FR-016). Parses the resolved config through the vendored {@link safeParseTrafficConfig} validator and
 * returns its `policy` (coverageTarget / maxRoutes / bakeBudgetMs / seed) as a `HeadPolicy` the prebake
 * phase honors. Returns `undefined` when no `traffic:` block is declared OR the block is invalid — so an
 * absent/malformed block falls back to the runtime's fixed default head (build NEVER fails on config;
 * a malformed block is surfaced by the schema-validating `0 check`, not by breaking the build here). This
 * is the missing plumbing: an operator setting `traffic.policy.coverageTarget` / `maxRoutes` in ever.yml
 * now has a REAL effect on the baked head, instead of the build always using the fixed default.
 */
export function trafficHeadPolicyFromConfig(
  config: Record<string, unknown> | undefined,
): HeadPolicy | undefined {
  const block = config?.["traffic"];
  // An ABSENT `traffic:` key ⇒ no override (the runtime default head applies). We do NOT default-fill
  // for an absent block: the fixed default path stays byte-identical unless the operator opts in.
  if (block === undefined) return undefined;
  const parsed = safeParseTrafficConfig(block);
  if (!parsed.success) return undefined; // invalid block ⇒ fall back to default (never fail the build).
  return parsed.data.policy;
}

/**
 * Read the committed `.ever/traffic/latest.json` and rank the prebake head from it (FR-005/006). A
 * MISSING or CORRUPT summary degrades to an EMPTY head with an honest reason — the build NEVER fails on
 * absent/bad telemetry (D4, FR-009). The head is intersected with the build PLAN's routes so a route
 * the committed summary names but the current content no longer produces is never baked (phantom routes).
 *
 * The decision is computed SOLELY from the committed summary + the plan (no production DB, FR-009); the
 * `reproducibleKey` proves the same committed repo yields the same head on any target (FR-010).
 */
export async function prebakePhase(
  cwd: string,
  planRoutes: readonly PlannedRoute[],
  opts: BuildOpOptions = {},
): Promise<PrebakePhase> {
  const store = opts.trafficStore ?? new FsTrafficStore({ everDir: opts.everDir ?? join(cwd, ".ever") });
  const summary = await store.readLatest(); // corrupt/missing → null (D4)
  if (summary === null) {
    return {
      fromCommittedTraffic: false,
      prebakedRoutes: [],
      coverage: 0,
      reproducibleKey: "",
      reason: "no committed .ever/traffic/ summary (or it was unreadable) — empty head (Tier-1 serves all).",
    };
  }
  // The current build's routes ARE the route manifest the head is intersected against (phantom-route safe).
  const manifest = {
    version: "build",
    routes: planRoutes.map((r) => ({ pattern: r.route, parameterized: false })),
  };
  const { targets, coverage, reproducibleKey } = selectPrebakeTargetsWithPolicy(
    summary,
    manifest,
    opts.headPolicy,
  );
  return {
    fromCommittedTraffic: true,
    prebakedRoutes: targets.map((t) => t.route),
    coverage,
    reproducibleKey,
  };
}

/**
 * Run `0 build` for an environment: assemble the deterministic plan, then (unless `bake: false`)
 * invoke the REAL bake seam to produce a deployable bundle on disk. Returns the structured result the
 * command emits — `baked: true` with the produced artifact when a bundle was genuinely written.
 */
export async function runBuild(
  cwd: string,
  env: Environment,
  opts: BuildOpOptions = {},
): Promise<BuildOpResult> {
  const plan = await buildOpPlan(cwd, "build", env);

  const base = {
    phase: "build" as const,
    env,
    outputDir: "ever.output/",
    routes: plan.routes,
    routeCount: plan.routes.length,
    target: plan.target,
    model: plan.model,
    env_refs: plan.env,
    existingRender: plan.existingRender,
  };

  // PREBAKE PHASE (FR-005/006): read the committed `.ever/traffic/` summary and rank the head. A
  // missing/corrupt summary degrades to an empty head (D4) — the build still succeeds either way. This
  // is computed from committed inputs only; it never reaches a production DB (FR-009).
  const prebake = await prebakePhase(cwd, plan.routes, opts);
  const baseWithPrebake = { ...base, prebake };

  if (opts.bake === false) {
    // Plan-only build (no live bake requested).
    return { ...baseWithPrebake, baked: false, bakeReason: "bake skipped (--no-bake)." };
  }

  // BI-MODAL surfaces (P7): statically render the bundled agent surfaces (proto-rest/llms-txt/proto-mcp)
  // so the deployable bundle serves `/api`, `/llms.txt`, `/mcp` AND honors `Accept` on a known route —
  // "one source, every audience" survives the bake. Creds-free (reads the local data repo over fs); an
  // empty/codeless repo yields empty surface maps and the bake stays HTML-only exactly as before.
  const ranked = rankRoutesByHead(plan.routes, prebake.prebakedRoutes);
  const baked = await bakeSurfaceBodies(cwd, ranked.map((r) => r.route));
  const pages = await markdownHeads(cwd, ranked);

  // Match dev's home selection before traffic ranking. A missing index gets a copy of the
  // first authored page at /, without changing route counts or the traffic plan.
  const first = plan.routes[0];
  if (first && !ranked.some((r) => r.route === "/")) {
    const html = pages.get(first.route);
    if (html !== undefined) {
      pages.set("/", html);
      const audiences = baked.routeAudiences[first.route];
      if (audiences) baked.routeAudiences["/"] = audiences;
      ranked.push({ ...first, route: "/" });
    }
  }

  // Lower the plan into the bake artifact and run the REAL bake seam (Nitro when installed, else a
  // dependency-free local bake) so the build produces a deployable bundle ON DISK (FR-006). The baked
  // routes are ORDERED RANKED-HEAD-FIRST (the committed traffic ranking) so the head bakes as Tier-0
  // ahead of the tail — the bake reads the committed RANKING, not the raw plan order (FR-005/006).
  const artifact = artifactFromPlan({
    routes: ranked,
    htmlFor: (r) => pages.get(r.route),
    ...(Object.keys(baked.surfaces).length > 0 ? { surfaces: baked.surfaces } : {}),
    ...(Object.keys(baked.routeAudiences).length > 0 ? { routeAudiences: baked.routeAudiences } : {}),
  });
  const seamOpts: BakeSeamOptions = {
    cwd,
    ...(opts.preset ? { preset: opts.preset } : {}),
    ...(opts.outputDir ? { outputDir: opts.outputDir } : {}),
  };
  // Baker selection: an explicit injected chain wins (tests); else `localBake` forces the
  // dependency-free standalone bake; else the default chain (Nitro-preferred) is used.
  const outcome = opts.bakers
    ? await bakeArtifact(artifact, seamOpts, opts.bakers)
    : opts.localBake
      ? await bakeArtifact(artifact, seamOpts, [bakeLocalBundle])
      : await bakeArtifact(artifact, seamOpts);

  if (outcome.baked) {
    if (!opts.outputDir && !opts.bakers) await registerBuild(cwd, env);
    return {
      ...baseWithPrebake,
      // The bundle's output root is the durable deliverable; surface it as the build's outputDir.
      outputDir: outcome.bundle.outputDir,
      baked: true,
      bundle: outcome.bundle,
    };
  }
  return { ...baseWithPrebake, baked: false, bakeReason: outcome.reason };
}

/**
 * Order the plan's routes so the committed-traffic ranked HEAD comes first (in head order), then the
 * remaining tail routes in their existing deterministic plan order. The set of routes is unchanged
 * (every plan route is still baked) — only the ORDER reflects the demand ranking, so the head is the
 * Tier-0 prefix the bake carries first (FR-006). A route in the head that is NOT in the plan is
 * dropped here (the plan is the source of truth for what content exists; phantom routes never bake).
 */
function rankRoutesByHead(
  planRoutes: readonly PlannedRoute[],
  head: readonly string[],
): PlannedRoute[] {
  const byRoute = new Map(planRoutes.map((r) => [r.route, r]));
  const ordered: PlannedRoute[] = [];
  const seen = new Set<string>();
  // Head first, in ranked order (skip any head route the plan does not actually produce).
  for (const route of head) {
    const planned = byRoute.get(route);
    if (planned && !seen.has(route)) {
      ordered.push(planned);
      seen.add(route);
    }
  }
  // Then the tail, in the plan's existing deterministic order.
  for (const planned of planRoutes) {
    if (!seen.has(planned.route)) {
      ordered.push(planned);
      seen.add(planned.route);
    }
  }
  return ordered;
}
