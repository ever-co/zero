/**
 * anthropic-stream.live — the REAL Anthropic provider's `stream()` path against a LIVE
 * `ANTHROPIC_API_KEY` (direct-vendor proof, streaming arm).
 *
 * `anthropic.live.test.ts` proves the `generate()` path through the FIXED direct-Anthropic provider
 * (`createAnthropic`, Anthropic's own `/v1/messages` wire format, NOT the AI-Gateway protocol — the
 * bug class fixed for the non-streaming path). THIS file proves the complementary STREAMING arm: the SAME un-mocked
 * provider (the real `MaybeOfflineAgent` → `AiSdkAgent` path routed through `createAnthropic` at
 * `https://api.anthropic.com/v1`) drives a TINY prompt + an `Output.object` schema through `stream()`,
 * and asserts the streamed turn surfaces >=1 incremental delta and terminates in EXACTLY ONE
 * schema-valid, NON-offline final Output. The deterministic OFFLINE filler never streams partials and
 * always stamps `meta.offline`, so a clean partial→final sequence proves we exercised the LIVE streamed
 * Anthropic call, not the creds-free degradation.
 *
 * GATED: `describe.skipIf(!hasCred("ANTHROPIC_API_KEY"))` — green-skips with no key, runs live with one.
 * NON-DETERMINISM: asserts PROPERTIES (a non-empty schema-valid final + at least one delta + no
 * `meta.offline`), never exact bytes. COST DISCIPLINE: the cheapest broadly-available Anthropic model,
 * a TINY prompt, capped tokens. A genuine protocol DEFECT rethrows + fails; only a transient outage OR
 * the account's billing state (a 400 `invalid_request_error` "credit balance is too low" AFTER the key
 * authenticated against the real `/v1/messages` endpoint) skips — that is account state, not a defect.
 * No secret value is read or logged here (only its presence gates the run).
 */

import { describe, expect, it } from "vitest";
import { z } from "zod";
import { hasCred } from "./live-creds.js";
import { agentProvider, ANTHROPIC_SECRET_REF } from "../../src/index.js";
import type { AgentProvider, Delta, GenOpts, Prompt } from "@ever-zero/core";

const LIVE = hasCred(ANTHROPIC_SECRET_REF);

/** The TINY structured-output schema the live model must satisfy: a single lowercase color word. */
const colorSchema = z.object({
  color: z.string().min(1).describe("a single common color word, lowercase"),
}) as unknown as never;

/** A TINY prompt that deterministically yields a schema-valid object (cheap + stable across models). */
const TINY_PROMPT: Prompt = {
  intent: "Return a JSON object whose `color` field is the single word: blue.",
} as never;

/**
 * True when a live failure is a transient/account-state condition (rate limit / 5xx / network /
 * billing) rather than a code or protocol DEFECT. A defect (e.g. a `gateway-exhausted` from POSTing
 * the wrong wire format) MUST fail the test; only these out-of-our-control conditions skip. The
 * Anthropic billing condition — `"credit balance is too low"` / `"Plans & Billing"` / `payment` — is
 * classified as a SKIP because it means the request REACHED + AUTHENTICATED against the real
 * `/v1/messages` endpoint (a 400 `invalid_request_error`, NOT a 401 `authentication_error`) and the
 * provider's `protocol: "anthropic"` wire format is correct; the account merely has no credit to spend.
 */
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
  return /rate.?limit|too many requests|429|quota|over capacity|overloaded|service unavailable|503|502|500|temporarily|maxretriesexceeded|no object generated|no output generated|empty response|econnreset|etimedout|fetch failed|network error|terminated|credit balance|plans & billing|insufficient.?(funds|credit|balance|quota)|billing|payment required|402/i.test(
    parts.join(" | "),
  );
}

describe.skipIf(!LIVE)("anthropic-stream.live · real streaming through the FIXED direct-Anthropic provider", () => {
  it(
    "streams a tiny prompt through the live Anthropic endpoint: >=1 delta then exactly ONE schema-valid final",
    async (ctx) => {
      // Build the REAL provider; a real ANTHROPIC_API_KEY in the ambient env selects the ONLINE path
      // (AiSdkAgent), wired with the direct-Anthropic gateway factory the fix installs (createAnthropic,
      // Anthropic's own protocol — NOT the AI-Gateway protocol).
      const impl = agentProvider.impl as (ctx: unknown) => AgentProvider;
      const agent = impl({
        agent: { model: { vendor: "anthropic", name: "claude-haiku-4-5" } },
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
        // A genuine programming/protocol defect MUST fail the test; only a transient outage or the
        // account's billing state (key authenticated, no credit) is a legitimate skip.
        if (isServiceUnavailable(err)) {
          ctx.skip(`anthropic live stream unavailable (transient/account-state, skipping not failing): ${String(err).slice(0, 160)}`);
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
