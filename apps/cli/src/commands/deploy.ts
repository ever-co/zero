/**
 * `0 deploy [--prod] [--prebuilt] [--target=<env>]` — deploy via the configured DeployTarget adapter
 * (FR-005; §70.1, §70.5).
 *
 * Default is preview; `--prod` selects production. `--prebuilt` ships the EXISTING `ever.output/`
 * render WITHOUT re-rendering (the Vercel `--prebuilt` analog, FR-005). `--target=<name>` selects a
 * NAMED environment (RESOLVED): one of the three built-ins OR a custom env declared
 * under ever.yml `environments:`; an unknown `--target` errors clearly (it never silently defaults).
 *
 * HONEST re-render claim (re-audit #3/#8): this CLI deploy path NEVER re-renders — with or without
 * `--prebuilt` it ships an existing `0 build` artifact (or a synthetic placeholder reference when none
 * exists on disk). A true re-render is the runtime engine's job, invoked by `0 build`. The result
 * therefore reports `rerendered: false` with the render's honest `renderSource`, not a `!prebuilt` lie.
 *
 * A thin pass-through to the resolved DeployTarget (Principle 8). promote/rollback are alias
 * re-points, no rebuild — see `0 promote` / `0 rollback`.
 */

import { Flags } from "@oclif/core";
import { resolveCatalogPackage } from "@ever-zero/catalog";
import { EverCommand } from "../base-command.js";
import { resolveDeployOpsWithNodeFallback, type CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { resolveDeployRender } from "../ops/deploy-ops.js";
import {
  resolveTargetEnvironment,
  UnknownTargetEnvironmentError,
  type DeployEnvironment,
} from "../ops/environments.js";
import { readEverYml } from "../ever-yml.js";
import { buildOpPlan, type PlannedRoute } from "../ops/plan.js";
import { prebakePhase } from "../ops/build-op.js";

/**
 * The OSS deploy target-type the CLI ships bundled + discoverable creds-free. `--target-type node`
 * (the default when discoverable) selects the standalone-runtime node target; the other target TYPES
 * (vercel/cloudflare/aws/…) stay OPT-IN — they only resolve when their package is installed + bound,
 * never as a creds-free fallback (OSS-only defaults).
 */
const OSS_DEFAULT_TARGET_TYPE = "node";

/**
 * Resolve a `--target-type <node|vercel|...>` selection to its real `@ever-zero/*` deploy package through
 * the catalog (the single source of truth, 027). DISTINCT from `--target` (which selects an
 * ENVIRONMENT). Returns the resolved package name, or `undefined` for an unknown target-type.
 */
export function resolveTargetTypePackage(targetType: string): string | undefined {
  return resolveCatalogPackage(targetType);
}

/**
 * Lower the deterministic build PLAN's routes into the Tier-0 heads the node ops bridge bakes + serves
 * (the same content-root-relative provenance convention `0 build` bakes — bake-seam `artifactFromPlan`).
 * Used to feed `tier0RoutesFor` so the creds-free node deploy serves the repo's real route SET.
 */
function tier0HeadsFromRoutes(routes: readonly PlannedRoute[]): Array<{ route: string; html: string }> {
  return routes.map((r) => ({
    route: r.route,
    html: `<!doctype html><title>${r.route}</title><!-- ever tier-0 head: ${r.source} -->`,
  }));
}

/**
 * The `+ build · N routes prebaked (X% of traffic)` coverage line (012 FR-005/006; design "0 deploy").
 * Reads the committed `.ever/traffic/` summary, ranks the head against the deploy plan's routes, and
 * reports the count + traffic coverage — empty (0 routes) when no committed summary exists (D4).
 */
export function prebakeCoverageLine(routeCount: number, coverage: number): string {
  const pct = Math.round(coverage * 100);
  return `+ build · ${routeCount} ${routeCount === 1 ? "route" : "routes"} prebaked (${pct}% of traffic)`;
}

export default class Deploy extends EverCommand {
  static override summary = "Deploy via the configured target adapter (default: preview).";
  static override description =
    "Deploys through the resolved DeployTarget (Principle 8). Default is a preview deploy; `--prod` " +
    "selects production. `--prebuilt` ships the EXISTING ever.output/ render WITHOUT re-rendering " +
    "(the Vercel --prebuilt analog, FR-005). promote/rollback are alias re-points — see `0 promote` " +
    "/ `0 rollback`.";
  static override examples = [
    "0 deploy                 # preview deploy",
    "0 deploy --prod          # production deploy",
    "0 deploy --prod --prebuilt   # ship the existing render, no re-render",
    "0 deploy --ref feature/x     # Ever One: a preview of that branch at <project>-feature-x.sites.example",
    "0 deploy --ref pr:42         # Ever One: a preview of pull request 42",
  ];
  static override flags = {
    prod: Flags.boolean({ description: "deploy to production", default: false }),
    // Additive v2 flags (FR-005). MUST NOT re-spec the base deploy flow.
    prebuilt: Flags.boolean({
      description: "deploy the existing ever.output/ render without re-rendering",
      default: false,
    }),
    target: Flags.string({
      // RESOLVED: `--target=<name>` selects a NAMED environment — one of the three
      // built-ins OR a custom env declared under ever.yml `environments:`. An unknown name errors clearly.
      description:
        "select a named environment: production | preview | development, or a custom env declared " +
        "under ever.yml `environments:`",
    }),
    "target-type": Flags.string({
      // DISTINCT from `--target` (which is the ENVIRONMENT). `--target-type` selects the deploy TARGET
      // TYPE — `node` (the OSS default, bundled + discoverable creds-free) | vercel | cloudflare | aws |
      // … — resolved through @ever-zero/catalog. Default = node when discoverable (OSS-only defaults;
      // vercel/cloudflare/aws stay opt-in). An unknown target-type errors clearly.
      description:
        "select the deploy TARGET TYPE (distinct from --target=env): node (OSS default) | ever (Ever One) | " +
        "vercel | cloudflare | aws | azure | digitalocean | kubernetes",
    }),
    // Ever One parity R151 (spec 012): the git ref to deploy. A PREVIEW with a ref gets its own host
    // (`<project>-<ref>.sites.example`). Absent on an Ever One preview: the CI PR ref, the CI branch, then
    // the checked-out branch (resolved by the Ever One target). Other targets ignore it.
    ref: Flags.string({
      description: "the git ref to deploy: a branch, pr:<n>, refs/…, or a sha (Ever One previews get one host per ref)",
    }),
    json: Flags.boolean({ description: "machine-readable output", default: false }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { flags } = await this.parse(Deploy);
    if (!ctx.isEverRepo || ctx.resolved === null) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }
    // Resolve the deploy environment. `--prod` → production; `--target=<name>` selects a NAMED env
    // (built-in OR a custom one declared under ever.yml `environments:`),
    // erroring clearly on an unknown target; the default (neither flag) is preview. `--target` takes
    // precedence over the preview default when present; `--prod` and `--target` together prefer --prod.
    let env: DeployEnvironment;
    if (flags.prod) {
      env = "production";
    } else if (flags.target !== undefined) {
      try {
        const doc = await readEverYml(ctx.cwd);
        env = resolveTargetEnvironment(doc, flags.target);
      } catch (err) {
        if (err instanceof UnknownTargetEnvironmentError) {
          return this.fail(
            { error: "unknown-target", target: flags.target, message: err.message, known: err.known },
            2,
          );
        }
        // Defense-in-depth: the only error the try-block can produce is `UnknownTargetEnvironmentError`
        // (handled above) — `readEverYml` swallows ALL IO/parse errors and returns `{}`, and
        // `resolveTargetEnvironment` throws ONLY that typed error. So no real input reaches this rethrow;
        // it guards against a future try-block that surfaces an unexpected error (never silently masked).
        /* v8 ignore next — defensive: the try-block only throws UnknownTargetEnvironmentError (handled above). */
        throw err;
      }
    } else {
      env = "preview";
    }
    // Resolve the deploy TARGET TYPE (distinct from the env above). Precedence: the `--target-type`
    // flag > the ever.yml `deploy:` token resolved at boot (`ctx.deployTargetType`) > the OSS `node`
    // default. The default is the OSS node target when discoverable (vercel/cloudflare/aws stay opt-in).
    // An unknown target-type errors clearly through the catalog — it never silently defaults to node.
    const targetType = flags["target-type"] ?? ctx.deployTargetType ?? OSS_DEFAULT_TARGET_TYPE;
    if (resolveTargetTypePackage(targetType) === undefined) {
      return this.fail(
        { error: "unknown-target-type", "target-type": targetType, hint: "node | vercel | cloudflare | aws | …" },
        2,
      );
    }

    // REAL no-infra half: read the repo + config and assemble the deterministic deploy plan FIRST
    // (routes, resolved target, env-var refs, the existing immutable render). The plan is creds-free.
    const plan = await buildOpPlan(ctx.cwd, "deploy", env);
    // The committed-traffic prebake coverage (FR-005/006): how many routes the build prebaked + what
    // fraction of traffic they cover, read from the committed `.ever/traffic/` summary. Empty when no
    // summary exists (D4) — the deploy still proceeds; the coverage line just reports 0 routes.
    const prebake = await prebakePhase(ctx.cwd, plan.routes);
    // Resolve the deploy ops WITH the OSS creds-free node fallback (the REF-MISMATCH fix), through the
    // shared deploy-family helper so `0 deploy` and the ops verbs (promote/rollback/inspect/logs/alias)
    // wire the fallback ONE way. Only the `node` target-type (the OSS default) gets it — a non-node
    // `--target-type` (vercel/…) never does, so it errors clearly when its own opt-in package is not
    // bound. The bridge bakes the plan's real route SET + serves it locally; the fallback is used ONLY
    // when the booted registry binds no target (additive — a real bound target still wins).
    const ops = await resolveDeployOpsWithNodeFallback(ctx, {
      targetType,
      tier0RoutesFor: () => tier0HeadsFromRoutes(plan.routes),
    });
    try {
      // Resolve the render to ship AND its HONEST source. The CLI deploy path NEVER re-renders: it
      // ships the latest `0 build` artifact (`existing`) or a synthetic placeholder reference
      // (`synthetic`) — neither invokes the runtime render engine. A true re-render is `0 build`'s job.
      const { render, source } = await resolveDeployRender(ctx.cwd, env);
      // TODO(infra): the live upload/alias-assignment is the resolved DeployTarget's; it needs live
      //   creds (a hosted token / a self-host endpoint). The plan above + this delegation are real.
      const result = await ops.deploy(render, {
        prod: flags.prod,
        prebuilt: flags.prebuilt,
        ...(flags.target !== undefined ? { target: flags.target } : {}),
        ...(flags.ref !== undefined ? { ref: flags.ref } : {}),
      });
      // A hosted target (Ever One) also reports its deployment id, the ref it built and where the ref
      // came from — surfaced additively (a local target returns just the url).
      const hostedOut = result as { deploymentId?: unknown; ref?: unknown; refSource?: unknown; status?: unknown };
      return this.ok({
        phase: "deploy",
        env,
        targetType,
        prod: flags.prod,
        prebuilt: flags.prebuilt,
        url: result.url,
        ...(typeof hostedOut.deploymentId === "string" ? { deploymentId: hostedOut.deploymentId } : {}),
        ...(typeof hostedOut.ref === "string" ? { ref: hostedOut.ref } : {}),
        ...(typeof hostedOut.refSource === "string" ? { refSource: hostedOut.refSource } : {}),
        ...(typeof hostedOut.status === "string" ? { status: hostedOut.status } : {}),
        // HONEST claim (re-audit #3/#8): the CLI deploy path does not re-render — it ships an existing
        // or synthetic render reference. The earlier `rerendered: !flags.prebuilt` was a lie (no
        // re-render is ever invoked here). A fresh render needs the runtime engine via `0 build`.
        rerendered: false,
        // A HOSTED target (Ever One) built the ref from Git on the platform — no local render shipped.
        ...(typeof hostedOut.deploymentId === "string"
          ? { renderSource: "hosted", rerenderNote: "built on the hosting platform from Git — no local render was shipped." }
          : {
              renderSource: source, // "existing" (an `0 build` artifact) | "synthetic" (placeholder ref)
              renderId: render.id,
              rerenderNote:
                source === "existing"
                  ? "shipped the existing ever.output/ render as-is (no re-render — run `0 build` for a fresh one)."
                  : "no on-disk render for this env — shipped a placeholder reference; run `0 build` to produce a real render.",
            }),
        plan: { routes: plan.routes, target: plan.target, model: plan.model, env_refs: plan.env },
        // The committed-traffic prebake coverage line (FR-005/006, design "0 deploy"): "N routes
        // prebaked (X% of traffic)" + the structured numbers behind it (reproducible from the repo).
        prebake: {
          routes: prebake.prebakedRoutes.length,
          coverage: prebake.coverage,
          fromCommittedTraffic: prebake.fromCommittedTraffic,
          line: prebakeCoverageLine(prebake.prebakedRoutes.length, prebake.coverage),
        },
      });
    } catch (err) {
      // No resolved target → surface the deterministic PLAN + the clear "no target" reason, so a
      // creds-less environment still gets the reviewable deploy plan (FR-013).
      return this.fail(
        {
          error: "deploy-failed",
          message: String(err),
          plan: { env, routes: plan.routes, target: plan.target, model: plan.model, env_refs: plan.env },
        },
        1,
      );
    }
  }
}
