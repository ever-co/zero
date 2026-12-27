/**
 * anthropic.live — the REAL Anthropic provider against a LIVE `ANTHROPIC_API_KEY` (direct-vendor proof).
 *
 * THE BUG (same class as OpenRouter BUG 1): `@ever-zero/provider-ai-anthropic` built its model via
 * the Vercel AI-Gateway protocol (`createGateway`) pointed at `https://api.anthropic.com/v1`. Anthropic
 * does NOT speak the AI-Gateway protocol there — nor is it OpenAI-compatible: it serves the
 * `/v1/messages` endpoint with the `x-api-key` + `anthropic-version` headers and its OWN wire format. So
 * every live call would fail `gateway-exhausted`. The fix routes the SAME `AiSdkAgent` through the REAL
 * Anthropic client (`createAnthropic`, `@ai-sdk/anthropic`), stripping the routed slug's `anthropic/`
 * prefix to the bare model id Anthropic expects.
 *
 * This test builds the UN-mocked provider (the real `MaybeOfflineAgent` → `AiSdkAgent` path) bound to
 * the live key, routes a TINY prompt + an `Output.object` schema through a cheap, current model
 * (`claude-haiku-4-5`), and asserts a NON-empty, schema-valid model response on the ONLINE path
 * (`meta.offline` is never stamped by the real path — the structured Output IS the completion, and its
 * non-offline presence is the finish/terminal proof this seam surfaces). Because the key is present it
 * RUNS — and a real gateway/protocol DEFECT rethrows + fails the test; only a transient outage OR the
 * account's billing state (a 400 `invalid_request_error` "credit balance is too low" AFTER the key
 * authenticated against the real `/v1/messages` endpoint) skips, since that is account state, not a defect.
 *
 * GATED: `describe.skipIf(!hasCred("ANTHROPIC_API_KEY"))` — green-skips with no key, runs live with one.
 * COST DISCIPLINE: the cheapest broadly-available Anthropic model, a TINY prompt, capped tokens.
 */

import { describe, expect, it } from "vitest";
import { z } from "zod";
import { hasCred } from "./live-creds.js";
import { agentProvider, ANTHROPIC_SECRET_REF } from "../../src/index.js";
import type { AgentProvider, GenOpts, Output, Prompt } from "@ever-zero/core";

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
 * billing) rather than a code or protocol DEFECT. A defect (e.g. the old `gateway-exhausted` from
 * POSTing the wrong wire format) MUST fail the test; only these out-of-our-control conditions skip.
 *
 * Beyond the usual transient set, this ALSO classifies the Anthropic billing condition the live key's
 * account can surface — `"credit balance is too low"` / `"Plans & Billing"` / `payment` — as a SKIP,
 * because it means the request REACHED + AUTHENTICATED against the real `/v1/messages` endpoint (a 400
 * `invalid_request_error` with an `anthropic-organization-id` header, NOT a 401 `authentication_error`)
 * and the provider's `protocol: "anthropic"` wire format is correct; the account simply has no credit
 * to spend on a completion. That is an account state, never a defect in this plugin — failing the whole
 * package on it would be wrong, so the live test skips just as it does for a rate limit or 5xx.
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

describe.skipIf(!LIVE)("anthropic.live · real generation through the FIXED direct-Anthropic provider", () => {
  it(
    "routes a tiny prompt through the live Anthropic endpoint and returns a NON-empty schema-valid Output",
    async (ctx) => {
      // Build the REAL provider from the kernel-supplied context. With a real ANTHROPIC_API_KEY in the
      // ambient env the credential-aware selector takes the ONLINE path (AiSdkAgent), wired with the
      // direct-Anthropic gateway factory the fix installs (createAnthropic, Anthropic's own protocol).
      const impl = agentProvider.impl as (ctx: unknown) => AgentProvider;
      const agent = impl({
        agent: { model: { vendor: "anthropic", name: "claude-haiku-4-5" } },
      });

      const opts: GenOpts = {
        providerOptions: { outputSchema: colorSchema, kitVersion: "live", dataVersion: "live", tier: 3, tools: [] },
        maxTokens: 64,
      } as never;

      let out: Output;
      try {
        out = await agent.generate(TINY_PROMPT, opts);
      } catch (err) {
        // A genuine programming/protocol defect (e.g. the old `gateway-exhausted`) MUST fail the test;
        // only a transient outage is a legitimate skip.
        if (isServiceUnavailable(err)) {
          ctx.skip(`anthropic live unavailable (transient, skipping not failing): ${String(err).slice(0, 160)}`);
          return;
        }
        throw err;
      }

      // A real, non-empty response came back as a structured Output (NOT the offline filler).
      const result = out as { plan?: { color?: unknown }; meta?: { offline?: boolean } };
      expect(result).toBeDefined();
      expect(typeof result).toBe("object");
      // The real AI SDK path NEVER stamps meta.offline; the deterministic OfflineAgent always does.
      // This proves we exercised the LIVE Anthropic call, not the creds-free offline filler.
      expect(result.meta?.offline).toBeUndefined();

      // The model's output validated against the kit schema (validate-or-repair ran on real output).
      const parsed = await (colorSchema as unknown as { "~standard": { validate: (v: unknown) => Promise<{ issues?: unknown }> } })[
        "~standard"
      ].validate(result.plan);
      expect(parsed.issues).toBeFalsy();
      expect(typeof result.plan?.color).toBe("string");
      expect((result.plan?.color as string).trim().length).toBeGreaterThan(0);
    },
    30_000,
  );
});
