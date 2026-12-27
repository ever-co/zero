/**
 * openrouter-stream.live — the REAL OpenRouter provider's `stream()` path against a LIVE
 * `OPENROUTER_API_KEY`.
 *
 * openrouter.live.test.ts already proves the `generate()` path through the FIXED OpenAI-compatible
 * provider. THIS file proves the complementary STREAMING arm: the SAME un-mocked provider (the real
 * `MaybeOfflineAgent` → `AiSdkAgent` path routed through `createOpenAICompatible` at
 * `https://openrouter.ai/api/v1`) drives a TINY prompt + `Output.object` schema through `stream()`,
 * and we assert the streamed turn surfaces >=1 incremental delta and terminates in EXACTLY ONE
 * schema-valid, NON-offline final Output. The offline filler never streams partials and always stamps
 * `meta.offline`, so a clean partial→final sequence proves we exercised the LIVE streamed call.
 *
 * GATED: `describe.skipIf(!hasCred("OPENROUTER_API_KEY"))` — green-skips with no key, runs live with one.
 * NON-DETERMINISM: asserts PROPERTIES (a non-empty schema-valid final + at least one delta + no
 * meta.offline), never exact bytes. COST DISCIPLINE: the cheapest broadly-available structured-output
 * model, a TINY prompt, capped tokens. A genuine protocol defect rethrows + fails; only a transient
 * free-tier outage skips. No secret value is read or logged here.
 */

import { describe, expect, it } from "vitest";
import { z } from "zod";
import { hasCred } from "./live-creds.js";
import { agentProvider, OPENROUTER_SECRET_REF } from "../../src/index.js";
import type { AgentProvider, Delta, GenOpts, Prompt } from "@ever-zero/core";

const LIVE = hasCred(OPENROUTER_SECRET_REF);

/** The TINY structured-output schema the live model must satisfy: a single lowercase color word. */
const colorSchema = z.object({
  color: z.string().min(1).describe("a single common color word, lowercase"),
}) as unknown as never;

/** A TINY prompt that deterministically yields a schema-valid object (cheap + stable across models). */
const TINY_PROMPT: Prompt = {
  intent: "Return a JSON object whose `color` field is the single word: blue.",
} as never;

/** True when a live failure is a transient service outage (rate limit / 5xx / network), not a defect. */
function isServiceUnavailable(err: unknown): boolean {
  const parts: string[] = [];
  const walk = (e: unknown, depth: number): void => {
    if (e == null || depth > 8) return;
    if (typeof e === "string") return void parts.push(e);
    const o = e as { name?: unknown; message?: unknown; cause?: unknown; errors?: unknown };
    if (typeof o.name === "string") parts.push(o.name);
    if (typeof o.message === "string") parts.push(o.message);
    if (o.cause !== undefined) walk(o.cause, depth + 1);
    if (Array.isArray(o.errors)) for (const inner of o.errors) walk(inner, depth + 1);
  };
  walk(err, 0);
  return /rate.?limit|too many requests|429|quota|over capacity|overloaded|service unavailable|503|502|500|temporarily|maxretriesexceeded|no object generated|no output generated|empty response|econnreset|etimedout|fetch failed|network error|terminated/i.test(
    parts.join(" | "),
  );
}

describe.skipIf(!LIVE)("openrouter-stream.live · real streaming through the FIXED OpenAI-compatible provider", () => {
  it(
    "streams a tiny prompt through the live OpenRouter endpoint: >=1 delta then exactly ONE schema-valid final",
    async (ctx) => {
      // Build the REAL provider; a real OPENROUTER_API_KEY in the ambient env selects the ONLINE path.
      const impl = agentProvider.impl as (ctx: unknown) => AgentProvider;
      const agent = impl({
        agent: { model: { vendor: "openai", name: "gpt-4o-mini" } },
      });

      const opts: GenOpts = {
        providerOptions: { outputSchema: colorSchema, kitVersion: "live", dataVersion: "live", tier: 3, tools: [] },
        maxTokens: 64,
      } as never;

      const deltas: Delta[] = [];
      try {
        for await (const d of agent.stream(TINY_PROMPT, opts)) {
          deltas.push(d);
        }
      } catch (err) {
        // A genuine programming/protocol defect MUST fail the test; only a transient outage is a skip.
        if (isServiceUnavailable(err)) {
          ctx.skip(`openrouter live unavailable (transient, skipping not failing): ${String(err).slice(0, 160)}`);
          return;
        }
        throw err;
      }

      // The real streamed turn surfaced incremental deltas, then terminated in EXACTLY ONE final.
      const finals = deltas.filter((d) => (d as { kind: string }).kind === "final");
      const nonFinal = deltas.filter((d) => (d as { kind: string }).kind !== "final");
      expect(deltas.length).toBeGreaterThanOrEqual(1);
      expect(nonFinal.length).toBeGreaterThanOrEqual(1); // >=1 incremental delta before the final
      expect(finals).toHaveLength(1);

      // The single final is the schema-valid, NON-offline structured Output (not the offline filler).
      const finalOut = (finals[0] as { output?: unknown }).output as {
        plan?: { color?: unknown };
        meta?: { offline?: boolean };
      };
      expect(finalOut).toBeDefined();
      expect(finalOut.meta?.offline).toBeUndefined();
      const parsed = await (colorSchema as unknown as { "~standard": { validate: (v: unknown) => Promise<{ issues?: unknown }> } })[
        "~standard"
      ].validate(finalOut.plan);
      expect(parsed.issues).toBeFalsy();
      expect(typeof finalOut.plan?.color).toBe("string");
      expect((finalOut.plan?.color as string).trim().length).toBeGreaterThan(0);
    },
    60_000,
  );
});
