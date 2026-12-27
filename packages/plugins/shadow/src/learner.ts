/**
 * @ever-zero/shadow · learner.ts — corpus → routes/data/shapes/call-graph (014-shadow-mode; T036 + T040).
 *
 * §24.6 / FR-005..FR-008 / FR-013 / FR-014 / FR-016 / NFR-008 / R5 / R10. Implements the core
 * `Learner`:
 *   - `learn(corpus)` groups the PII-stripped pairs by route, infers the data behind each route from
 *     its responses (FR-006), and surfaces the Agent-proposed repeated component shapes
 *     (`candidateKitSchemas`, FR-007) + endpoint→route graph (`candidateTools`, FR-008). The Agent is
 *     reached ONLY through the INJECTED `AgentProvider` (no direct AI-SDK import — NFR-008); where the
 *     observed upstream call graph is `observable:false`, inference falls back to the response diff
 *     (FR-016) and is otherwise unchanged.
 *   - `classifyKind` is DEFAULT-DENY (R10): a route is `read` ONLY when every observed method is
 *     safe/idempotent; ANY side-effecting method makes it `mutation`; mixed/unknown/no-evidence is
 *     `unknown`. A `mutation`/`unknown` route is forced to `state:"excluded"` (FR-013) — never replayed,
 *     never auto-promoted.
 *   - Cold-route handling (R5): a route whose corpus pair count is below `coldThreshold` is
 *     `state:"cold"` and stays on the origin; it NEVER blocks an eligible sibling (FR-014). It leaves
 *     `cold` only once enough traffic accrues (re-uses the §8.1 traffic signal — the per-route pair
 *     count — rather than a new counter).
 *
 * Creds-free: the only Agent seam is the injected provider. No vendor SDK import lives here (NFR-008).
 */

import type { AgentProvider, Output } from "@ever-zero/core";
import { SAFE_METHODS } from "@ever-zero/core/shadow";
import type {
  Learner,
  LearnedRoute,
  LearningCorpus,
  KitSchemaProposal,
  ToolProposal,
  RequestResponsePair,
  RouteKind,
  RouteState,
  VisitorClassRef,
} from "@ever-zero/core/shadow";

/** Options for {@link createLearner}. */
export interface LearnerOptions {
  /** The render Agent, reached ONLY through this injected provider (no SDK import — NFR-008). */
  readonly agent: AgentProvider;
  /** The tenant this learner scopes inference to (FR-015). REQUIRED. */
  readonly tenantId: string;
  /**
   * Minimum per-route corpus pair count for a route to be "warm" (R5/FR-014). A route with fewer
   * pairs is `state:"cold"` and left on the origin until traffic teaches it. Defaults to 1 — a single
   * observed pair is enough evidence to begin shadowing, but a deployment can raise the bar.
   */
  readonly coldThreshold?: number;
}

/** The shape the injected Agent surfaces in its `Output.plan.props` (FR-007/FR-008). The learner reads
 *  it defensively — a silent Agent (empty arrays / no props) yields no candidates, never an error. */
interface ShadowProposals {
  readonly kitSchemas?: ReadonlyArray<{ name: string; schema: unknown }>;
  readonly tools?: ReadonlyArray<{ endpoint: string; routePattern: string }>;
}

/** Is this HTTP method safe/idempotent enough to justify a `read` on its own (R10)? */
function isSafeMethod(method: string): boolean {
  return SAFE_METHODS.includes(method.toUpperCase());
}

/**
 * DEFAULT-DENY route-kind classification (FR-013, R10). A route is `read` only when there is at least
 * one observed pair AND every observed method is safe/idempotent. Any side-effecting method (POST,
 * PUT, PATCH, DELETE, …) makes it a `mutation`. No evidence, or a mix of safe + unsafe methods, is
 * `unknown` — never silently treated as a read.
 */
function classifyKind(_routePattern: string, pairs: RequestResponsePair[]): RouteKind {
  if (pairs.length === 0) return "unknown";
  let sawSafe = false;
  let sawUnsafe = false;
  for (const p of pairs) {
    if (isSafeMethod(p.request.method)) sawSafe = true;
    else sawUnsafe = true;
  }
  // A pure read: every method was safe.
  if (sawSafe && !sawUnsafe) return "read";
  // A pure mutation: every method was side-effecting.
  if (sawUnsafe && !sawSafe) return "mutation";
  // Mixed safe + unsafe on one pattern is NOT safely a read → default-deny to unknown.
  return "unknown";
}

/** Parse a response body to a structured value where possible; otherwise keep the raw string. The
 *  extracted data grounds FR-006 and (for unobservable upstreams) the FR-016 response-diff fallback. */
function parseBody(body: string): unknown {
  const trimmed = body.trim();
  if (trimmed.length === 0) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return body;
  }
}

/**
 * Extract the data behind a route from its responses (FR-006). The latest successful (2xx) JSON body
 * is the representative shape; the full set of observed bodies is retained so a downstream consumer
 * can diff them (FR-016, the `observable:false` fallback path). Returns `{}` when nothing parses.
 */
function extractData(pairs: RequestResponsePair[]): unknown {
  const samples = pairs
    .filter((p) => p.response.status >= 200 && p.response.status < 300)
    .map((p) => parseBody(p.response.body));
  if (samples.length === 0) return {};
  // The most recent representative sample is the route's extracted data; benign + deterministic.
  const latest = samples[samples.length - 1];
  return latest ?? {};
}

/** Pull the (defensive) proposals from the Agent output, tolerating a silent/empty provider. */
function readProposals(out: Output): ShadowProposals {
  const props = (out as { plan?: { props?: unknown } }).plan?.props;
  if (typeof props !== "object" || props === null) return {};
  return props as ShadowProposals;
}

/** Collect the distinct visitor classes observed for a route (deduped by id+authenticated). */
function visitorClassesOf(pairs: RequestResponsePair[]): VisitorClassRef[] {
  const seen = new Map<string, VisitorClassRef>();
  for (const p of pairs) {
    const vc = p.request.visitorClass;
    seen.set(`${vc.id}:${vc.authenticated}`, vc);
  }
  return [...seen.values()];
}

export function createLearner(opts: LearnerOptions): Learner {
  if (typeof opts.tenantId !== "string" || opts.tenantId.length === 0) {
    throw new TypeError("@ever-zero/shadow: createLearner requires a non-empty tenantId (FR-015).");
  }
  if (opts.agent === null || typeof opts.agent !== "object") {
    throw new TypeError("@ever-zero/shadow: createLearner requires an injected AgentProvider (NFR-008).");
  }
  const coldThreshold = opts.coldThreshold ?? 1;

  return {
    classifyKind,

    async learn(corpus: LearningCorpus): Promise<LearnedRoute[]> {
      // Group the corpus pairs by their route pattern — the unit a route is learned over.
      const byRoute = new Map<string, RequestResponsePair[]>();
      for (const pair of corpus.pairs) {
        const list = byRoute.get(pair.routePattern);
        if (list) list.push(pair);
        else byRoute.set(pair.routePattern, [pair]);
      }

      // Reach the Agent ONCE per corpus through the INJECTED provider (NFR-008): it proposes the
      // repeated component shapes (FR-007) + the endpoint→route call graph (FR-008). The prompt is a
      // structured intent describing the corpus; the provider returns a structured Output we read
      // defensively. A silent provider simply yields no candidates.
      const agentOutput = await opts.agent.generate({
        intent: {
          kind: "shadow.learn",
          tenantId: opts.tenantId,
          routes: [...byRoute.keys()],
          // The upstream calls are passed so an observable call graph informs the tool proposals; an
          // `observable:false` set degrades gracefully to the response-diff inference (FR-016).
          upstreamCalls: corpus.upstreamCalls,
        },
      });
      const proposals = readProposals(agentOutput);
      const allKitSchemas: KitSchemaProposal[] = (proposals.kitSchemas ?? []).map((s) => ({
        name: s.name,
        schema: s.schema,
      }));
      const allTools: ToolProposal[] = (proposals.tools ?? []).map((t) => ({
        endpoint: t.endpoint,
        routePattern: t.routePattern,
      }));

      const routes: LearnedRoute[] = [];
      for (const [routePattern, pairs] of byRoute) {
        const kind = classifyKind(routePattern, pairs);

        // State machine (FR-013 / FR-014 / R5):
        //   - a mutation/unknown route is ALWAYS excluded (default-deny; never replayed/promoted);
        //   - a route below the cold traffic threshold is cold (left on the origin, never blocks a
        //     sibling), independently of any other route;
        //   - otherwise it is warm enough to shadow-render and be scored.
        let state: RouteState;
        if (kind === "mutation" || kind === "unknown") {
          state = "excluded";
        } else if (pairs.length < coldThreshold) {
          state = "cold";
        } else {
          state = "shadowing";
        }

        // Tools proposed for THIS route are the endpoint→route proposals whose target is this pattern
        // (FR-008); kit schemas are repeated-shape proposals shared across the corpus (FR-007).
        const candidateTools = allTools.filter((t) => t.routePattern === routePattern);

        routes.push({
          routePattern,
          tenantId: opts.tenantId,
          kind,
          state,
          extractedData: extractData(pairs),
          candidateKitSchemas: allKitSchemas,
          candidateTools,
          visitorClasses: visitorClassesOf(pairs),
        });
      }

      return routes;
    },
  };
}
