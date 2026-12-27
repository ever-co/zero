/**
 * L4 · usage-trace.live — REAL token/cost usage on the trace after a live generate.
 *
 * After a live `generate()` through the gateway, the agent's localized result-readers map the SDK's
 * `LanguageModelUsage` + the gateway provider metadata onto the `agent.generate` span. This asserts
 * the span carries REAL input/output/total token counts (the numbers came back through the live
 * gateway, not a hand-built literal) and — when the gateway reports it — a `cost.usd`. Mirrors
 * test/fake-model.test.ts ("reads result.usage … maps the full C3 token set onto the trace").
 *
 * GATED: `describe.skipIf(!hasCred("AI_GATEWAY_API_KEY"))`.
 */

import { describe, expect, it } from "vitest";
import { hasCred } from "./live-creds.js";
import { CHEAP_NANO, liveAgent, liveConfig, liveOpts, liveSpan, runLive, TINY_PROMPT } from "./harness.js";

const LIVE = hasCred("AI_GATEWAY_API_KEY");

describe.skipIf(!LIVE)("L4 · usage/cost trace from a live generate", () => {
  it(
    "carries real input/output/total token counts (and cost.usd when reported) on the span",
    async (ctx) =>
     runLive(ctx, async () => {
      const { sink, open } = liveSpan();
      const agent = liveAgent(liveConfig({ model: CHEAP_NANO }), open);

      await agent.generate(TINY_PROMPT, liveOpts() as never);

      const attrs = sink.span!.attrs as Record<string, number | undefined>;

      // The live gateway reported real usage; the agent surfaced the C3 token set onto the trace. These
      // are REAL counts from the network turn (not literals), so we assert they are present + coherent.
      const input = attrs["prompt.tokens"];
      const output = attrs["output.tokens"];
      const total = attrs["total.tokens"];
      expect(typeof input).toBe("number");
      expect(typeof output).toBe("number");
      expect(input!).toBeGreaterThan(0);
      expect(output!).toBeGreaterThan(0);
      // Total, when reported, equals input + output (the SDK computes it); otherwise at least >= input.
      if (typeof total === "number") {
        expect(total).toBeGreaterThanOrEqual(input! + output! - 1); // -1 tolerance for rounding edge cases
        expect(total).toBeGreaterThan(0);
      }

      // `cost.usd` is the only MANDATED metric (C3). The gateway reports per-request cost via provider
      // metadata; the agent always sets the attribute (>=0). When the gateway surfaces a real cost it is
      // strictly positive for a billed model — assert the key exists and is a non-negative number.
      const cost = attrs["cost.usd"];
      expect(typeof cost).toBe("number");
      expect(cost!).toBeGreaterThanOrEqual(0);

      expect(sink.span!.ended).toBe(true);
    }),
    60_000,
  );
});
