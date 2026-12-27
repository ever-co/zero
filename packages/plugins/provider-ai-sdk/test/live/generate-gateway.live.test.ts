/**
 * L1 · generate-gateway.live — the REAL AiSdkAgent.generate() against the live Vercel AI Gateway.
 *
 * Builds the un-mocked {@link AiSdkAgent} (NOT the OfflineAgent) bound to a real `AI_GATEWAY_API_KEY`,
 * routes a TINY prompt + an `Output.object` schema through a CHEAP real model, and asserts the turn
 * ends in a schema-valid structured Output with a NON-offline trace. Mirrors the assertions in
 * test/fake-model.test.ts ("binds the kit schema … parses the model text into the typed plan") but
 * over the network instead of a fake LanguageModelV3.
 *
 * GATED: `describe.skipIf(!hasCred("AI_GATEWAY_API_KEY"))` — green-skips with no key, runs live with one.
 */

import { describe, expect, it } from "vitest";
import { hasCred } from "./live-creds.js";
import {
  CHEAP_MODEL,
  colorSchema,
  liveAgent,
  liveConfig,
  liveOpts,
  liveSpan,
  runLive,
  TINY_PROMPT,
} from "./harness.js";

const LIVE = hasCred("AI_GATEWAY_API_KEY");

describe.skipIf(!LIVE)("L1 · generate() against the live AI Gateway", () => {
  it(
    "builds the REAL AiSdkAgent, routes a tiny prompt + outputSchema to a cheap model, and returns a schema-valid Output with a non-offline trace",
    async (ctx) =>
     runLive(ctx, async () => {
      const { sink, open } = liveSpan();
      const agent = liveAgent(liveConfig({ model: CHEAP_MODEL }), open);

      const out = (await agent.generate(TINY_PROMPT, liveOpts() as never)) as {
        plan?: { color?: unknown };
        meta?: { offline?: boolean; kitVersion?: string };
        provenance?: unknown[];
      };

      // The live model's text was parsed by the REAL Output.object into the typed plan, then wrapped in
      // the vendor-free StructuredOutput. (Mirror: fake-model "parses the model text into the typed plan".)
      expect(out).toBeDefined();
      expect(typeof out).toBe("object");
      expect(typeof out).not.toBe("string");

      // The plan validates against the kit schema (the validate-or-repair boundary ran on real output).
      const parsed = await colorSchema["~standard"].validate(out.plan);
      expect(parsed.issues).toBeFalsy(); // a success result has no `issues`
      expect(typeof out.plan?.color).toBe("string");
      expect((out.plan?.color as string).length).toBeGreaterThan(0);

      // The Output is the NON-offline path: the deterministic OfflineAgent stamps meta.offline === true;
      // the real AI SDK path NEVER does. This proves we exercised the live gateway, not the offline filler.
      expect(out.meta?.offline).toBeUndefined();

      // The span recorded the routed provider/model from the live turn and a validate event, then ended.
      const span = sink.span!;
      expect(span.attrs["gateway.provider"]).toBe(CHEAP_MODEL.vendor);
      expect(span.attrs["gateway.model"]).toBe(CHEAP_MODEL.name);
      expect(span.attrs["gateway.fallback"]).toBe(0); // primary served, no failover
      expect(span.ended).toBe(true);
      const eventNames = span.events.map((e) => (e as { name: string }).name);
      expect(eventNames).toContain("validate");
    }),
    60_000,
  );
});
