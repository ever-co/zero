/**
 * Tier-3 · Synthesis (§8, §10, §15.1): full streamed generation + stream-and-fill.
 *
 * The expensive case the cheaper tiers are earned down from. On a Tier-3 miss the runtime:
 *   1. calls the resolved AgentProvider via `stream` for LOW TTFB (§15.1),
 *   2. tees the generation so the client streams while the cache fills (3→1 promotion, §10),
 *   3. returns the structured plan + the client stream + a `collected` promise the conductor
 *      awaits (off the socket's critical path) to validate, cache, and persist.
 *
 * This handler NEVER imports a model SDK — it reaches the model only through the AgentProvider
 * token the kernel resolved at boot (§75.3). It also never runs on a hit.
 *
 * v2 (029-self-healing-codegen): the streaming path here remains the TTFB render. The Tier-3
 * CODEGEN path (model emits TS/TSX → Oxc transpile → §58 gate → sandbox load) is now a BOUNDED
 * self-healing loop, not a single pass — see ./synthesis/heal-loop.ts (`createHealController`) and
 * ./synthesis/synthesis.ts (`synthesizeWithHeal`). The loop re-prompts with the exact error,
 * escalates, and falls back to a valid-by-construction template on exhaustion (§9.3).
 *
 * Grounding: §8 (Synthesis), §9.3 (self-healing codegen), §10 (stream-and-fill), §15.1 (TTFB).
 */

import { isOfflineOutput } from "./offline-marker.js";
import type { StandardSchemaV1 } from "@standard-schema/spec";
import type { InstructionPreamble } from "@ever-zero/core";
import { teeForStreamAndFill, type TeeResult } from "../concurrency/backpressure.js";
import { offload } from "../concurrency/offload.js";
import type { AgentProvider } from "../providers.js";
import type { AgentCallOptions } from "../tier-routing/model-routing.js";
import type { RenderPlan, RenderRequest } from "../types.js";

/** The output of a Tier-3 synthesis: the plan + the tee'd client/cache streams. */
export interface SynthesisResult {
  /** The structured plan (the LAST streamed value) — validated before projection (FR-009). */
  plan: RenderPlan;
  /** The client branch (low TTFB) and the cache-collector promise (stream-and-fill). */
  tee: TeeResult;
  /** True when the creds-free OFFLINE provider produced the plan (050 FR-028 `offline-agent`). */
  offline?: boolean;
}

/** Optional per-synthesis bindings beyond the model id + seed. */
export interface SynthesisOptions {
  /**
   * The kit's Output Standard Schema (owned by 004-render-ir), threaded onto the AgentProvider call as
   * `providerOptions.outputSchema` so the model's final Output is constrained-decoded + validated
   * against the kit grammar (007 FR-004/FR-005/FR-013). A REAL adapter (`@ever-zero/provider-ai-sdk`'s
   * `toAgentTurn`) — and the deterministic creds-free `OfflineAgent` that shares the same boundary —
   * THROWS "missing kit outputSchema" when this is absent, so Tier-3 synthesis through a real provider
   * could not complete before this seam. OPTIONAL + additive: with no schema the call carries no
   * `outputSchema` (the prior behaviour), so an in-test stub provider that ignores it is unaffected.
   */
  outputSchema?: StandardSchemaV1<unknown, unknown>;
  /**
   * The assembled INSTRUCTION-LAYER preamble (041-agent-instructions; FR-007/FR-014). Threaded onto the
   * AgentProvider call as `providerOptions.instructionPreamble` so the model's synthesis is framed by the
   * authored identity/rules/duties + the canonical sink as the leading `<instructions>` block of the
   * prompt (distinct from grounded data — Principle 5). An OPAQUE `{ text, contentHash }` the runtime
   * never interprets (§75.3); the provider reads it. OPTIONAL + additive: ABSENT ⇒ the call carries no
   * `instructionPreamble` (the prior behaviour), so an in-test stub / a greenfield repo is unaffected (FR-010).
   */
  instructionPreamble?: InstructionPreamble;
}

/**
 * The shape the AgentProvider yields on a Tier-3 stream: interleaved byte deltas (for TTFB) and a
 * final structured plan. We model it permissively (the adapter is feature 007) and normalize here.
 */
interface AgentStreamItem {
  /** A raw byte delta to forward to the client for TTFB. */
  delta?: Uint8Array;
  /** The terminal structured plan (present on the final item). */
  plan?: RenderPlan;
  /** The item carried the offline provider's marker (`meta.offline` / provenance source). */
  offline?: boolean;
}

/**
 * Run a Tier-3 synthesis. Drives the AgentProvider stream, forwarding byte deltas to a client
 * stream as they arrive (low TTFB) and resolving the structured plan at the end. The returned
 * client stream is tee'd so the cache-writer can drain the SAME generation independently (§10).
 *
 * @param agent the boot-resolved AgentProvider (called ONLY here, on a miss)
 * @param request the resolved RenderRequest
 * @param options per-tier model id + deterministic seed (model-routing.ts)
 * @param synthesisOptions optional per-synthesis bindings (the kit Output schema to constrain + validate
 *   the model's Output against — threaded onto the AgentProvider call so a REAL adapter completes)
 */
export async function synthesize(
  agent: AgentProvider,
  request: RenderRequest,
  options: AgentCallOptions,
  synthesisOptions: SynthesisOptions = {},
): Promise<SynthesisResult> {
  // Bind the kit's Output schema onto the AgentProvider call (007 FR-004/FR-013): a real adapter — and
  // the creds-free OfflineAgent that shares its validate boundary — REQUIRES `providerOptions.outputSchema`
  // to end the turn in a validated structured Output. Mirrors what Tier-2 templateFill threads. With no
  // schema supplied the options pass through unchanged (the prior behaviour) — strictly additive.
  // Build the per-synthesis providerOptions from the bindings present: the kit Output schema (007) and
  // the 041 instruction-layer preamble (FR-014). With NEITHER present, `options` pass through unchanged
  // (the prior behaviour) — strictly additive, so an in-test stub provider is unaffected.
  const providerOptions: Record<string, unknown> = {};
  if (synthesisOptions.outputSchema) providerOptions.outputSchema = synthesisOptions.outputSchema;
  if (synthesisOptions.instructionPreamble) providerOptions.instructionPreamble = synthesisOptions.instructionPreamble;
  const callOptions: AgentCallOptions & { providerOptions?: Record<string, unknown> } =
    Object.keys(providerOptions).length > 0 ? { ...options, providerOptions } : options;

  // The raw generation as a byte stream the conductor can tee. We build it from the provider's
  // async-iterable stream so the first bytes leave before generation completes (§15.1 TTFB).
  let resolvePlan!: (p: RenderPlan) => void;
  let producedOffline = false;
  let rejectPlan!: (e: unknown) => void;
  const planPromise = new Promise<RenderPlan>((res, rej) => {
    resolvePlan = res;
    rejectPlan = rej;
  });

  const signal = options.signal;
  const source = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        let finalPlan: RenderPlan | undefined;
        let offline = false;
        // offload() keeps the heavy provider call off the caller's synchronous tick (§15.1).
        await offload(async () => {
          for await (const raw of agent.stream(request, callOptions)) {
            // Honour cancellation promptly when a signal was supplied (open clarification C1). With
            // no signal (the default) this check is inert, so existing callers are unaffected.
            if (signal?.aborted) {
              throw signalAbortReason(signal);
            }
            const item = normalize(raw);
            if (item.delta && item.delta.byteLength > 0) controller.enqueue(item.delta);
            if (item.plan) finalPlan = item.plan;
            if (item.offline) offline = true;
          }
        });
        if (!finalPlan) {
          throw new Error("AgentProvider stream ended without a structured plan (FR-009)");
        }
        resolvePlan(finalPlan);
        producedOffline = offline;
        controller.close();
      } catch (err) {
        rejectPlan(err);
        controller.error(err);
      }
    },
  });

  const tee = teeForStreamAndFill(source);
  // If the generation fails (the stream errors / never yields a plan), the cache-branch collector
  // would otherwise reject with no handler — an unhandled rejection on the error path. We observe it
  // here: on success the conductor still awaits `tee.collected` for the durable cache write; on
  // failure the swallow keeps the error surfacing through `planPromise` alone (FR-009 fail-closed).
  tee.collected.catch(() => {});
  const plan = await planPromise; // the structured plan, for validate + cache
  return producedOffline ? { plan, tee, offline: true } : { plan, tee };
}

/** The reason an AbortSignal carries, or a generic AbortError when none was supplied. */
function signalAbortReason(signal: AbortSignal): unknown {
  const reason = (signal as AbortSignal & { reason?: unknown }).reason;
  if (reason !== undefined) return reason;
  const err = new Error("The synthesis stream was aborted");
  err.name = "AbortError";
  return err;
}

/**
 * Normalize whatever the AgentProvider yields into our delta/plan item. The provider contract
 * yields `unknown` (it is vendor-agnostic, feature 007); we accept the common shapes and fall back
 * to treating a final object as the plan.
 */
function normalize(raw: unknown): AgentStreamItem {
  if (raw instanceof Uint8Array) return { delta: raw };
  if (typeof raw === "string") return { delta: new TextEncoder().encode(raw) };
  if (raw && typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    const item: AgentStreamItem = {};
    if (o["delta"] instanceof Uint8Array) item.delta = o["delta"] as Uint8Array;
    else if (typeof o["delta"] === "string") item.delta = new TextEncoder().encode(o["delta"]);
    // A yielded object with an `ir` field IS a RenderPlan; otherwise treat the object as the plan.
    if ("ir" in o) item.plan = o as unknown as RenderPlan;
    else if (o["plan"] && typeof o["plan"] === "object") item.plan = o["plan"] as RenderPlan;
    if (isOfflineOutput(o)) item.offline = true;
    return item;
  }
  return {};
}
