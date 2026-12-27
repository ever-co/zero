/**
 * In-test fakes for the runtime lifecycle suite.
 *
 * Every external/IO capability the runtime reaches is faked here as a small in-process object:
 *  - a fake AgentProvider whose stream yields a canned structured plan (NO model / network),
 *  - a fake GroundingProvider over an in-memory fact list (NO data repo / vector DB),
 *  - a deterministic RenderEngine that lowers a plan to bytes (NO real kit / IO).
 *
 * The cache uses the runtime's own UnstorageCacheProvider on the default in-memory driver — a real
 * in-process implementation of the CacheProvider contract, not an external store.
 */

import type {
  AgentProvider,
  GroundingProvider,
  RenderEngine,
  ResolvedProviders,
  Transformer,
  Projection,
  RenderPlan,
  GroundingRef,
  Audience,
} from "../src/index.js";
import { createDefaultCache } from "../src/index.js";

/** A minimal valid render plan whose provenance points at the fake grounding sources. */
export function planFor(
  label: string,
  sources: GroundingRef[] = [{ uri: "datarepo:facts/fact-1.md", kind: "collection" }],
  links: { toRoute: string }[] = [],
): RenderPlan {
  return {
    ir: { type: "Page", props: { label }, children: [] },
    provenance: sources,
    links: links.map((l) => ({ toRoute: l.toRoute, resolved: false })),
  };
}

export interface FakeAgentOptions {
  /** The plan the agent "generates". Defaults to a grounded plan. */
  plan?: RenderPlan;
  /**
   * The plan the agent's `generate` returns when DIFFERENT from the streamed `plan` — i.e. the plan a
   * heal RETRY regenerates from. Defaults to `plan` (generate === stream). Set this to model an Agent
   * that streams a malformed/failing plan but REGENERATES a clean one when re-prompted with the error
   * (the §9.3 honest recovery edge: the heal loop's regenerate seam re-invokes `generate`).
   */
  regeneratePlan?: RenderPlan;
  /** Byte deltas streamed before the final plan (low-TTFB simulation). */
  deltas?: string[];
  /** A spy counter incremented every time the agent is invoked. */
  onCall?: () => void;
}

/**
 * A fake AgentProvider. Its `stream` yields byte deltas then a terminal object carrying the
 * structured plan (the `ir`-bearing shape the runtime's synthesize() normalizes as the plan).
 * The runtime calls the model ONLY on a miss, so `onCall` is a hard assertion lever for the
 * cache-before-model invariant. Its `generate` returns {@link FakeAgentOptions.regeneratePlan}
 * (defaulting to the streamed `plan`) — the plan the heal loop's regenerate seam lowers on a retry.
 */
export function makeFakeAgent(opts: FakeAgentOptions = {}): AgentProvider {
  const deltas = opts.deltas ?? ["<main>", "hello"];
  const plan = opts.plan ?? planFor("synth");
  const regeneratePlan = opts.regeneratePlan ?? plan;
  return {
    async generate() {
      opts.onCall?.();
      return regeneratePlan as unknown as never;
    },
    async *stream() {
      opts.onCall?.();
      for (const d of deltas) yield d as unknown as never;
      // Terminal item: an object with an `ir` field IS the RenderPlan (synthesize() + coercePlan()).
      yield plan as unknown as never;
    },
  };
}

/**
 * A render plan whose IR is genuinely MALFORMED — its `ir` is a primitive string, not a render-kit
 * node. The REAL codegen lowering ({@link import('../src/index.js').lowerPlanToTsx}) cannot turn it into
 * valid component source, so {@link import('../src/index.js').codegenSourceFor} emits source that
 * GENUINELY fails the transpile stage — the real first-attempt failure the §9.3 heal loop re-runs on
 * (no synthetic marker). Pair it with {@link makeFakeAgent}'s `regeneratePlan` to model recovery.
 *
 * NOTE: this plan is malformed for the CODEGEN path specifically; callers that route it through the
 * earlier validate stage would reject it there. The wiring tests pass it on the Tier-3 codegen miss
 * path where the heal loop owns the failure.
 */
export function malformedCodegenPlan(): RenderPlan {
  return {
    ir: "not-a-render-kit-node",
    provenance: [{ uri: "datarepo:facts/fact-1.md", kind: "collection" }],
    links: [],
  };
}

/** A fake AgentProvider that never yields a structured plan — to exercise the FR-009 failure path. */
export function makeEmptyAgent(): AgentProvider {
  return {
    async generate() {
      return undefined as unknown as never;
    },
    // eslint-disable-next-line require-yield
    async *stream() {
      // yields only byte deltas, never a plan
      yield "partial" as unknown as never;
    },
  };
}

export interface FakeGroundingOptions {
  /** The grounding refs every retrieve() returns. */
  sources?: GroundingRef[];
  /** Provide a deterministic toy embedder for the L2 semantic layer. */
  withEmbed?: boolean;
  onRetrieve?: (query: string) => void;
}

/**
 * A fake GroundingProvider over an in-memory source list. `retrieve` returns repo-path rows
 * (each with `uri`/`id`) that the ground stage maps to provenance refs and hashes into a
 * dataVersion. Optionally exposes a deterministic toy embedder for L2.
 */
export function makeFakeGrounding(opts: FakeGroundingOptions = {}): GroundingProvider {
  const sources = opts.sources ?? [{ uri: "datarepo:facts/fact-1.md", kind: "collection" }];
  const base: GroundingProvider = {
    async retrieve(query: string) {
      opts.onRetrieve?.(query);
      // The ground stage reads `row.uri ?? row.id`.
      return sources.map((s) => ({ id: s.uri, uri: s.uri })) as unknown as never;
    },
  };
  if (!opts.withEmbed) return base;
  return {
    ...base,
    async embed(text: string) {
      // Deterministic toy embedding over char codes — no model, no network.
      const v = Array.from(text).map((c) => c.charCodeAt(0) / 255);
      return v as unknown as never;
    },
  };
}

export interface FakeRenderOptions {
  kitVersion?: string;
  onProject?: (audience: Audience) => void;
}

/**
 * A deterministic RenderEngine: lowers a plan to a byte stream carrying the plan's label + the
 * audience, with a per-audience content type. No real kit, no IO — proves the bi-modal projection
 * (one plan, many audiences) without feature 004.
 */
export function makeFakeRender(opts: FakeRenderOptions = {}): RenderEngine {
  const kitVersion = opts.kitVersion ?? "kit-1";
  const contentTypeFor = (a: Audience): string =>
    a === "agent-json"
      ? "application/json; charset=utf-8"
      : a === "agent-md"
        ? "text/markdown; charset=utf-8"
        : "text/html; charset=utf-8";
  return {
    kitVersion,
    project(plan: RenderPlan, audience: Audience): Projection {
      opts.onProject?.(audience);
      const label =
        plan.ir && typeof plan.ir === "object"
          ? ((plan.ir as { props?: { label?: string } }).props?.label ?? "")
          : "";
      const text = `audience=${audience};label=${label};links=${plan.links
        .map((l) => l.toRoute)
        .join(",")}`;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(text));
          controller.close();
        },
      });
      return { body, contentType: contentTypeFor(audience) };
    },
  };
}

/** A transformer stub — the runtime references it on the Tier-3 novel-code path (not exercised here). */
export function makeFakeTransformer(): Transformer {
  return {
    async compile(source: string) {
      return { module: source, integrity: `sha256-${source.length}` };
    },
  };
}

/** Assemble a full ResolvedProviders bundle with sensible fakes; override any field. */
export function makeProviders(over: Partial<ResolvedProviders> = {}): ResolvedProviders {
  return {
    agent: over.agent ?? makeFakeAgent(),
    grounding: over.grounding ?? makeFakeGrounding(),
    cache: over.cache ?? createDefaultCache(),
    render: over.render ?? makeFakeRender(),
    transformer: over.transformer ?? makeFakeTransformer(),
    // 035-runtime-provider: pass through the OPTIONAL active-runtime bundle when a test wires one so
    // the request path can obtain its facet from it (FR-003). Default (omitted) ⇒ no `runtime` field,
    // so the bare `providers.agent` is used — byte-identical to before (NFR-001).
    ...(over.runtime ? { runtime: over.runtime } : {}),
  };
}

/** Drain a ReadableStream<Uint8Array> to a string — for asserting projected bodies. */
export async function streamToString(stream: ReadableStream<Uint8Array> | null): Promise<string> {
  if (!stream) return "";
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  return new TextDecoder().decode(
    chunks.reduce<Uint8Array>((acc, c) => {
      const next = new Uint8Array(acc.length + c.length);
      next.set(acc);
      next.set(c, acc.length);
      return next;
    }, new Uint8Array()),
  );
}
