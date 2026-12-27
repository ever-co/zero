/**
 * E-F13 · WHOLE-FLOW e2e: the STREAMING path emits deltas → ONE final, EQUIVALENT to non-streaming.
 *
 * 002 FR-003 / Acceptance #2 promises: `stream()` emits incremental `partial` deltas and TERMINATES
 * in a single complete `Output` that is EQUIVALENT IN KIND to the one `generate()` returns for the
 * same inputs (probabilistic *planning*, deterministic *output*; §75.3). The streaming CONTRACT +
 * conformance A2 are green in `@ever-zero/core`, and the REAL offline {@link OfflineAgent} of
 * `@ever-zero/provider-ai-sdk` implements `stream()` end-to-end (it emits `partial({ partialPlan })` then
 * a terminal `final(...)`) — but NOTHING in `apps/e2e` drove a whole stream through a real agent and
 * proved the deltas-→-one-final equivalence. This is that leg.
 *
 * It is CREDS-FREE and DETERMINISTIC: it constructs the REAL `@ever-zero/provider-ai-sdk` OFFLINE provider
 * (the same deterministic AgentProvider the creds-free `0`, the examples, and the console run on — no
 * model, no network, no credential) and, for a FIXED `(intent, dataVersion, seed)`:
 *   1. collects every `stream(prompt, opts)` delta and asserts ≥1 `partial`;
 *   2. asserts EXACTLY ONE `final` and that it is the LAST delta (`isFinal`);
 *   3. asserts the final delta's `output.plan` DEEP-EQUALS the plan `generate(prompt, opts)` returns
 *      for the same inputs — the stream/non-stream equivalence FR-003 requires.
 *
 * No live credential is needed; the offline provider's `ai` surface is never reached (it is the same
 * deterministic synthesis path proven in `provider-ai-sdk/test/offline.test.ts`). A small GATED LIVE
 * leg (`it.skipIf(!hasCred("AI_GATEWAY_API_KEY"))`) repeats the structural assertions through the real
 * gateway for extra fidelity — green-skips creds-free.
 */

import { describe, expect, it } from "vitest";
import { z } from "zod";

// --- The REAL @ever-zero/provider-ai-sdk OFFLINE AgentProvider (creds-free, deterministic) ---
import { OfflineAgent, type OfflineAgentDeps } from "@ever-zero/provider-ai-sdk";

// --- Real @ever-zero/core seam types + delta discriminators (the streaming contract under test) ---
import {
  isFinal,
  isPartial,
  type Delta,
  type GenOpts,
  type Output,
  type Prompt,
  type StandardSchema,
} from "@ever-zero/core";

// --- The gated live agent (real provider-ai-sdk over the AI Gateway) ---
import { hasCred } from "./live-creds.js";

// ---------------------------------------------------------------------------
// A fixed, deterministic turn: one intent, one kit schema, one (dataVersion, seed). The offline
// provider synthesizes a schema-valid plan from this schema; the same inputs must yield the same plan
// from generate() and from the stream's terminal final (FR-003 determinism + equivalence).
// ---------------------------------------------------------------------------

/** A minimal real Zod kit schema (exposes the `~standard` Standard-Schema shape) the plan validates to. */
const planSchema = z.object({
  type: z.literal("screen"),
  heading: z.string().min(1),
  tags: z.array(z.string()).min(1),
}) as unknown as StandardSchema<unknown>;

/** The ONE fixed prompt the whole equivalence pivots on. */
const PROMPT: Prompt = "render the careers page";

/** The fixed (intent, dataVersion, seed) opts — identical for both generate() and stream(). */
function fixedOpts(): GenOpts {
  return {
    seed: 7,
    providerOptions: {
      outputSchema: planSchema,
      kitVersion: "9.9.9",
      dataVersion: "dv-e2e-f13",
      tier: 3,
    },
  } as unknown as GenOpts;
}

/** Construct the REAL creds-free OFFLINE provider (no secret needed — model is just a label here). */
function makeOfflineAgent(): OfflineAgent {
  const deps: OfflineAgentDeps = {
    config: {
      provider: "provider-ai-sdk",
      model: { vendor: "anthropic", name: "claude-sonnet-4-5" },
      secretRef: "AI_GATEWAY_API_KEY",
      repair: { maxAttempts: 2, onExhaustion: "reject" },
    },
  };
  return new OfflineAgent(deps);
}

/** Drain an AsyncIterable<Delta> stream into an ordered array. */
async function collectDeltas(stream: AsyncIterable<Delta>): Promise<Delta[]> {
  const deltas: Delta[] = [];
  for await (const d of stream) deltas.push(d);
  return deltas;
}

/** The plan carried by an Output (a branded `{ plan, schema }`). */
function planOf(output: Output): unknown {
  return (output as { plan: unknown }).plan;
}

describe("E-F13 · streaming path: deltas → ONE final, equivalent to generate() (FR-003 / Acceptance #2)", () => {
  it("OFFLINE: stream() emits ≥1 partial, exactly one final (LAST), and its plan deep-equals generate()'s", async () => {
    const agent = makeOfflineAgent();

    // (1) Drive the REAL streaming path for the fixed turn and collect every delta in order.
    const deltas = await collectDeltas(agent.stream(PROMPT, fixedOpts()));

    // (a) At least one incremental `partial` delta toward the Output (low-TTFB progress, FR-003).
    const partials = deltas.filter(isPartial);
    expect(partials.length).toBeGreaterThanOrEqual(1);

    // (b) EXACTLY ONE terminal `final`, and it is the LAST delta (a stream never continues past final).
    const finals = deltas.filter(isFinal);
    expect(finals).toHaveLength(1);
    expect(isFinal(deltas[deltas.length - 1]!)).toBe(true);

    // (c) The final carries a complete Output equivalent in kind to generate()'s: its plan
    //     DEEP-EQUALS the plan generate(prompt, opts) returns for the SAME (intent, dataVersion, seed).
    const finalDelta = finals[0]!;
    const streamedPlan = planOf(finalDelta.output);

    const generated = await agent.generate(PROMPT, fixedOpts());
    const generatedPlan = planOf(generated);

    expect(streamedPlan).toEqual(generatedPlan);

    // The equivalent Output is a real, non-empty validated plan (not a stub / empty object).
    expect(streamedPlan).toBeTypeOf("object");
    expect(streamedPlan).not.toBeNull();
    expect(Object.keys(streamedPlan as object).length).toBeGreaterThan(0);
    // And it satisfies the SAME kit schema both paths were given (schema-valid terminal Output, FR-004).
    expect((await planSchema["~standard"].validate(streamedPlan)).issues).toBeUndefined();
  });

  it("OFFLINE: the stream is DETERMINISTIC — a second stream's final plan is identical (golden, §10)", async () => {
    const agent = makeOfflineAgent();

    const firstFinal = (await collectDeltas(agent.stream(PROMPT, fixedOpts()))).filter(isFinal)[0]!;
    const secondFinal = (await collectDeltas(agent.stream(PROMPT, fixedOpts()))).filter(isFinal)[0]!;

    expect(planOf(secondFinal.output)).toEqual(planOf(firstFinal.output));
  });

  // --- GATED LIVE leg: the SAME equivalence through the REAL model over the AI Gateway. ----------
  // Green-skips with no credential; runs for real when AI_GATEWAY_API_KEY is present. A live model is
  // probabilistic, so we assert the STRUCTURAL contract (≥1 partial, exactly one trailing final, the
  // final carrying a non-empty plan) rather than byte-equality across two independent inferences.
  // `runLive` serializes + retries and SKIPS (never fails) on a transient free-tier gateway throttle.
  it.skipIf(!hasCred("AI_GATEWAY_API_KEY"))(
    "LIVE (gated): a real-model stream still emits ≥1 partial and terminates in exactly one final",
    async (ctx) => {
      // Imported lazily so the creds-free run never loads the live harness. `withKitSchema(..., {force})`
      // wraps the real AiSdkAgent so every turn carries the real Zod plan schema the adapter requires.
      const { makeLiveAgent, withKitSchema, runLive } = await import("../../cli/test/live/agent.js");
      const agent = withKitSchema(makeLiveAgent(), { force: true });

      await runLive(ctx, async () => {
        const deltas = await collectDeltas(agent.stream(PROMPT));

        expect(deltas.filter(isPartial).length).toBeGreaterThanOrEqual(1);
        const finals = deltas.filter(isFinal);
        expect(finals).toHaveLength(1);
        expect(isFinal(deltas[deltas.length - 1]!)).toBe(true);

        const plan = planOf(finals[0]!.output);
        expect(plan).toBeTypeOf("object");
        expect(plan).not.toBeNull();
      });
    },
    120_000,
  );
});
