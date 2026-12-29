/**
 * Stage 7 · Project (§7 step 7, §55, §75.3, Constitution P7): lower ONE plan to the audience surface.
 *
 * Project takes the SINGLE validated plan and lowers it to the request's audience via the resolved
 * RenderEngine. The same plan projects to human-html, agent-md/json, mcp, or crawler — one synthesis
 * paid once, projected per audience (the bi-modal core, P7). Emitted links are integrity-checked here
 * against the route manifest BEFORE serving (FR-019): a dangling link is repaired or dropped, never
 * served (§11).
 *
 * PLACEMENT (026 §58.2 / §9.4): the post-gate "WHERE does cleared output run" decision is made HERE,
 * around the projection — server-edge (default), the Vercel-Sandbox microVM, or the governed client
 * tier. The DEFAULT policy is server-edge (`default-server`), which is exactly the prior behaviour:
 * the projection runs on the trusted server. Placement changes WHERE projection runs, never WHAT it
 * produces (determinism preserved across placement, FR-019) — so for the default the projected body
 * is byte-identical to before. The decision is recorded on `ctx.placement` for telemetry/downstream.
 *
 * INVARIANT: exactly ONE plan is projected, parameterized by `request.audience` (§55, P7).
 *
 * Grounding: §7 step 7, §11, §55, §75.3, §58.2, FR-019, Constitution P7. Nothing invented.
 */

import { asRuntimeError, RuntimeError } from "../errors.js";
import { enforceLinkIntegrity } from "../links/integrity.js";
import type { ManifestResolver } from "../links/manifest.js";
import type { KitSchema } from "./validate.js";
import { asGatePass } from "../placement/contracts.js";
import type {
  ClientExecution,
  ExecutionProfileName,
  PlacementDecider,
  PlacementDecision,
  PlacementOptIn,
  PlacementProfile,
  PlacementRequest,
} from "../placement/contracts.js";
import { NO_CLIENT_RUNTIME } from "../placement/detect.js";
import type { ClientRuntimeCapabilities } from "../placement/contracts.js";
import type { OutputModeSelection, Projection, RenderEngine } from "../providers.js";
import type { PipelineContext } from "./context.js";

/**
 * Resolves the per-request placement INPUTS from the pipeline context: the SafetyProfile to apply,
 * the cleared output's required execution profile, the detected client caps, and the route/output
 * opt-in. The default resolver (see {@link defaultPlacementPolicy}) reproduces server-edge behaviour
 * — `clientExecution: 'deny'`, no opt-in — so the decider returns `default-server` for every request.
 * A deployment that wants the client tier swaps in a resolver that reads the route's ever.yml opt-in.
 */
export interface PlacementPolicy {
  /** The SafetyProfile this request renders under (default profiles deny the client tier, FR-010). */
  profileFor(ctx: PipelineContext): PlacementProfile;
  /** The execution profile the cleared output requires (maps to allowedExecutionProfiles, FR-011). */
  requiredProfileFor(ctx: PipelineContext): ExecutionProfileName;
  /** The detected client-runtime caps for this request (absent → NO_CLIENT_RUNTIME → server). */
  capsFor(ctx: PipelineContext): ClientRuntimeCapabilities;
  /** The route/output-mode opt-in + identifiers the decision is made under (FR-006, FR-020). */
  requestFor(ctx: PipelineContext): PlacementRequest;
}

export interface ProjectDeps {
  layoutSchema?: KitSchema;
  render: RenderEngine;
  manifest: ManifestResolver;
  /**
   * The post-gate placement decider (026, FR-001). OPTIONAL: when omitted the project stage behaves
   * exactly as before (server-edge projection, no decision recorded). `createRuntime` binds a
   * default decider + {@link defaultPlacementPolicy} so placement is decided per request out of the box.
   */
  placement?: PlacementDecider;
  /** Resolves the placement inputs from the context; defaults to {@link defaultPlacementPolicy}. */
  placementPolicy?: PlacementPolicy;
  /**
   * The human-render-path CSP + Trusted-Types header builder (016 FR-013, FR-006 runtime half; 026
   * FR-013). OPTIONAL: when omitted NO `content-security-policy` is recorded (the prior behaviour).
   * `createRuntime` binds a strict default builder (enabled by default, NFR-004). Called with the
   * resolved placement decision so `connect-src` can reflect the profile (FR-006); it returns the
   * header value to record on `ctx.csp`, or `undefined` to record none (e.g. a non-human audience or
   * CSP disabled). The project stage owns construction so the conductor stays config-agnostic.
   */
  csp?: (ctx: PipelineContext, placement: PlacementDecision | undefined) => string | undefined;
  /**
   * Resolve the effective OUTPUT MODE for this request from config (018-output-modes, FR-010): the
   * author's `output:` setting (global + an optional per-route override → a render-kit mode like
   * `site` | `app`). OPTIONAL: when omitted, OR when the resolved mode is `undefined`, the project
   * stage lowers exactly as before via {@link RenderEngine.project} — byte-identical to today. When a
   * mode IS resolved AND the engine implements {@link RenderEngine.lower}, the stage dispatches to
   * `lower(plan, audience, mode, subMode?)` so the author's mode actually drives serve-time lowering;
   * if `lower` returns `undefined` (no concrete renderer for an unshipped mode) the stage falls back
   * to `project` (the documented Q1 safe-fallback). `createRuntime` wires this from `RuntimeConfig`.
   */
  outputModeFor?(ctx: PipelineContext): OutputModeSelection | undefined;
}

/** Build the project stage bound to the resolved RenderEngine + the route manifest resolver. */
export function makeProject(deps: ProjectDeps) {
  const placementPolicy = deps.placementPolicy ?? defaultPlacementPolicy;
  return async function project(ctx: PipelineContext): Promise<PipelineContext> {
    if (!ctx.plan || !ctx.request) {
      throw new RuntimeError(
        "projection-failed",
        "Project ran before a validated plan + request were present",
        { stage: "project" },
      );
    }
    try {
      // Link integrity: repair/drop dangling links before the plan reaches a client (FR-019).
      const { plan: safePlan } = enforceLinkIntegrity(ctx.plan, deps.manifest);
      // Compose only at projection. Cache the original plan so layouts never accumulate on hits.
      let documentPlan = safePlan;
      if (ctx.document?.layouts.length) {
        let ir = safePlan.ir;
        // Check each component as the root, even for kits whose root validator is shallow.
        for (const type of ctx.document.layouts.toReversed()) {
          ir = { type, props: {}, children: [ir] };
          const check = await deps.layoutSchema?.["~standard"].validate(ir);
          if (!check || check.issues) {
            throw new RuntimeError("projection-failed", "Invalid document layout", { stage: "project" });
          }
        }
        documentPlan = { ...safePlan, ir };
      }

      // PLACEMENT (026 §58.2): decide WHERE the (gate-cleared) output runs, around the projection.
      // The plan that crossed validate IS the cleared output; we brand it a GatePass for the decider
      // (the §16 policy gate owns asGatePass in production — here validate is the clearing edge). The
      // decision changes WHERE, never WHAT: for the default (server-edge) the projection is identical.
      let placement: PlacementDecision | undefined;
      if (deps.placement) {
        const cleared = asGatePass(documentPlan, placementPolicy.requiredProfileFor(ctx));
        placement = deps.placement.decide(
          cleared,
          placementPolicy.profileFor(ctx),
          placementPolicy.capsFor(ctx),
          placementPolicy.requestFor(ctx),
        );
      }

      // Lower the ONE plan to the request's audience (P7). Determinism holds across placement (FR-019).
      // OUTPUT MODE (018, FR-010): when a mode is resolved AND the engine can `lower`, the author's
      // `output:` setting drives the lowering TARGET (site static HTML vs app islands, etc.) through
      // the kit's renderer registry; otherwise — no policy, no `lower`, or an unshipped mode that the
      // engine resolves to `undefined` — fall back to the bare `project` (byte-identical to today, and
      // the documented Q1 safe-fallback for unshipped modes). Mode changes the target, never the audience.
      const projection = await lowerForMode(deps, documentPlan, ctx);

      const next: PipelineContext = {
        ...ctx,
        plan: safePlan,
        body: projection.body,
        contentType: projection.contentType,
      };
      if (placement) next.placement = placement;
      // SECURITY (016 FR-013): record the strict CSP + Trusted-Types header value to set on the served
      // human-html response, built from the resolved placement profile's host allowlist (FR-006). The
      // builder returns `undefined` for a non-human audience or when CSP is disabled — so nothing is
      // recorded then (additive). `toResponse` reads `ctx.csp` and sets `content-security-policy`.
      const csp = deps.csp?.(ctx, placement);
      if (csp) next.csp = csp;
      return next;
    } catch (err) {
      throw asRuntimeError(err, "projection-failed", "project");
    }
  };
}

/**
 * Lower the plan for the request, dispatching to {@link RenderEngine.lower} when the author's output
 * mode is resolved AND the engine implements it, else the bare {@link RenderEngine.project} (FR-010).
 *
 * The dispatch is conservative by construction so it is byte-identical to the prior behaviour whenever
 * the mode wiring is not engaged:
 *  - no `outputModeFor` policy bound → `project` (the prior path).
 *  - a policy that resolves `undefined` (e.g. no `output:` set) → `project`.
 *  - the engine does not implement `lower` (the contract floor is `project`-only) → `project`.
 *  - the engine's `lower` returns `undefined` (no concrete renderer for an unshipped mode, the Q1
 *    safe-fallback) → `project`.
 * Only when ALL of {policy resolves a mode, engine has `lower`, `lower` returns a Projection} hold does
 * the author's mode drive the lowered output. `ctx.request` is guaranteed present (checked by the caller).
 */
async function lowerForMode(
  deps: ProjectDeps,
  safePlan: PipelineContext["plan"] & {},
  ctx: PipelineContext,
): Promise<Projection> {
  const audience = ctx.request!.audience;
  const selection = deps.outputModeFor?.(ctx);
  if (selection && typeof deps.render.lower === "function") {
    const lowered = await deps.render.lower(safePlan, audience, selection.mode, selection.subMode);
    if (lowered) return lowered;
    // `lower` declined this mode (unshipped renderer) → safe fallback to the inert `project` lowering.
  }
  return deps.render.project(safePlan, audience);
}

/**
 * The DEFAULT placement policy: server-edge for every request (the prior behaviour, FR-004). The
 * profile denies the client tier (`clientExecution: 'deny'`) and the opt-in is `server-edge`, so the
 * decider short-circuits at the opt-in check and returns `{ placement: 'server-edge', reason:
 * 'default-server' }` — no detector, no sandbox, no client execution. A deployment overrides this to
 * read per-route ever.yml opt-ins without touching the project stage (the policy is the seam).
 */
export const defaultPlacementPolicy: PlacementPolicy = {
  profileFor(ctx: PipelineContext): PlacementProfile {
    return {
      name: "default",
      clientExecution: "deny", // default profiles deny the client tier (FR-010)
      allowedExecutionProfiles: [],
      placementFloor: {
        noIframeEver: true,
        gateBeforeExecution: true,
        noClientExecOfUnclearedOutput: true,
        ladderNeverDowngradesIsolation: true,
      },
    };
  },
  requiredProfileFor(): ExecutionProfileName {
    return "standard"; // a standard projection requires no sandbox profile
  },
  capsFor(): ClientRuntimeCapabilities {
    return NO_CLIENT_RUNTIME; // no client runtime detected by default → server (FR-006)
  },
  requestFor(ctx: PipelineContext): PlacementRequest {
    const route = ctx.request?.route ?? "/";
    return {
      routeId: route,
      clientId: ctx.request?.visitorClass.role ?? "anon",
      // No opt-in → the decider returns `default-server` (server-edge), the prior behaviour (FR-004).
      optIn: { placement: "server-edge", profile: "default" },
    };
  },
};

// ---- the ever.yml-driven placement policy (026 FR-020, the declarative path) -------------------
// FR-018/FR-019/FR-020: an operator opts a ROUTE into the client tier declaratively in ever.yml (the
// `execution:` block, parsed by @ever-zero/kit-html's `loadRoutePlacement`). This factory turns those
// parsed per-route opt-ins into a `PlacementPolicy` whose `requestFor().optIn` + `profileFor()`
// reflect the DECLARED route — so the client tier activates from config, not only from a hand-rolled
// policy. `createRuntime` derives `config.placement.policy` from ever.yml via this seam.

/**
 * A single route's parsed `execution:` opt-in — the STRUCTURAL mirror of `@ever-zero/kit-html`'s
 * `LoadedRoutePlacement` (the runtime mirrors the contract rather than importing the plugin, the same
 * M0 seam pattern the placement `contracts.ts` uses). Carries BOTH the {@link PlacementOptIn} threaded
 * into {@link PlacementRequest.optIn} AND the per-route profile RAISE (`clientExecution` +
 * `allowedExecutionProfiles`) the schema permits over the named base profile (FR-010/FR-011).
 */
export interface RoutePlacementOptIn {
  /** The opt-in threaded into {@link PlacementRequest.optIn} (placement + named profile + TT override). */
  readonly optIn: PlacementOptIn;
  /** The client-execution level this route RAISES the named base profile to (schema default `'deny'`). */
  readonly clientExecution: ClientExecution;
  /** The execution profiles this route allowlists (schema default `['standard']`, never an iframe). */
  readonly allowedExecutionProfiles: readonly ExecutionProfileName[];
}

/** Options for {@link makeConfigPlacementPolicy}. */
export interface ConfigPlacementPolicyOptions {
  /**
   * The parsed per-route `execution:` opt-ins keyed by routeId (the exact `ctx.request.route`), from
   * ever.yml via `@ever-zero/kit-html`'s `loadRoutePlacement`. A route ABSENT from this map falls through to
   * the server-edge default (byte-identical to {@link defaultPlacementPolicy}) — additive, opt-in only.
   */
  readonly routes: Readonly<Record<string, RoutePlacementOptIn>>;
  /**
   * Resolve a NAMED base {@link PlacementProfile} (e.g. `'strict'`) the route's opt-in raises over. The
   * default constructs a floor-bound default-deny profile carrying the name verbatim (FR-010); a
   * deployment injects `@ever-zero/kit-html`'s `resolvePlacementProfile` to honor the kit's built-in
   * profiles (their base allowlists, checks). The route's own `clientExecution` +
   * `allowedExecutionProfiles` are applied ON TOP of whichever base this returns.
   */
  readonly resolveBaseProfile?: (name: string) => PlacementProfile;
  /**
   * The execution profile a cleared plan REQUIRES on a client-eligible route (matched against the
   * profile's allowlist, FR-011). DEFAULT: `'standard'`. A deployment whose kit compiles to a stronger
   * profile (e.g. `sandbox-worker`) returns it here so the allowlist match is meaningful.
   */
  readonly requiredProfileFor?: (ctx: PipelineContext) => ExecutionProfileName;
  /**
   * The detected client-runtime caps for a request (FR-006/FR-007). DEFAULT: {@link NO_CLIENT_RUNTIME}
   * — no runtime detected ⇒ the decider downgrades to the server, so a declarative opt-in is inert
   * until a real detector is wired (the client-detect plugin). A deployment injects a detector here.
   */
  readonly capsFor?: (ctx: PipelineContext) => ClientRuntimeCapabilities;
}

/** The floor-bound default-deny base profile the config policy raises when no kit resolver is injected. */
function defaultBaseProfile(name: string): PlacementProfile {
  return {
    name,
    clientExecution: "deny", // default-deny; the route's opt-in raises it (FR-010)
    allowedExecutionProfiles: [],
    placementFloor: {
      noIframeEver: true,
      gateBeforeExecution: true,
      noClientExecOfUnclearedOutput: true,
      ladderNeverDowngradesIsolation: true,
    },
  };
}

/**
 * Build a {@link PlacementPolicy} from the ever.yml `execution:` opt-ins (FR-020, the declarative path).
 *
 * For a request whose `ctx.request.route` is in {@link ConfigPlacementPolicyOptions.routes}:
 *  - `requestFor().optIn` is the route's parsed {@link PlacementOptIn} — so a `placement: client` route
 *    actually reaches the client-tier branch of the decider (rather than the hard-wired server-edge
 *    opt-in of {@link defaultPlacementPolicy}); and
 *  - `profileFor()` is the resolved base profile RAISED by the route's `clientExecution` +
 *    `allowedExecutionProfiles` — so a `clientExecution: allow-worker-quickjs` route lifts the
 *    default-deny profile to permit the client tier (FR-010/FR-011). The placement FLOOR is preserved
 *    unchanged (the raise never weakens the floor, FR-015/FR-017).
 * A request whose route is ABSENT from the map behaves EXACTLY as {@link defaultPlacementPolicy}
 * (server-edge, deny) — so wiring this policy is a no-op for every route that declares no `execution:`
 * block (additive, regression-safe).
 */
export function makeConfigPlacementPolicy(options: ConfigPlacementPolicyOptions): PlacementPolicy {
  const resolveBaseProfile = options.resolveBaseProfile ?? defaultBaseProfile;
  const requiredProfileFor = options.requiredProfileFor;
  const capsFor = options.capsFor;

  function routeFor(ctx: PipelineContext): RoutePlacementOptIn | undefined {
    const route = ctx.request?.route ?? "/";
    return options.routes[route];
  }

  return {
    profileFor(ctx: PipelineContext): PlacementProfile {
      const declared = routeFor(ctx);
      if (!declared) return defaultPlacementPolicy.profileFor(ctx);
      const base = resolveBaseProfile(declared.optIn.profile);
      // RAISE the base profile with the route's declared client-execution + allowlist (FR-010/FR-011),
      // never below the floor (which is carried through verbatim, FR-015/FR-017).
      return {
        ...base,
        clientExecution: declared.clientExecution,
        allowedExecutionProfiles: [...declared.allowedExecutionProfiles],
        placementFloor: base.placementFloor,
      };
    },
    requiredProfileFor(ctx: PipelineContext): ExecutionProfileName {
      return requiredProfileFor?.(ctx) ?? defaultPlacementPolicy.requiredProfileFor(ctx);
    },
    capsFor(ctx: PipelineContext): ClientRuntimeCapabilities {
      return capsFor?.(ctx) ?? defaultPlacementPolicy.capsFor(ctx);
    },
    requestFor(ctx: PipelineContext): PlacementRequest {
      const declared = routeFor(ctx);
      if (!declared) return defaultPlacementPolicy.requestFor(ctx);
      const route = ctx.request?.route ?? "/";
      return {
        routeId: route,
        clientId: ctx.request?.visitorClass.role ?? "anon",
        optIn: declared.optIn, // the DECLARED ever.yml opt-in (FR-020, acceptance #3)
      };
    },
  };
}
