/**
 * L3 · gateway-failover.live — REAL hosted-first failover over the live Vercel AI Gateway.
 *
 * A BAD primary model id (a non-existent gateway model) makes the live gateway reject the first hop
 * with a real 4xx/5xx; the agent's `withFailover` then routes to a GOOD cheap fallback that recovers
 * and produces the schema-valid Output. Mirrors test/fake-model.test.ts ("fails over through the REAL
 * SDK … recovering on the next hop") but the failure is a genuine gateway error, not a fake throw.
 *
 * GATED: `describe.skipIf(!hasCred("AI_GATEWAY_API_KEY"))`.
 */

import { describe, expect, it } from "vitest";
import { hasCred } from "./live-creds.js";
import {
  CHEAP_FALLBACK,
  colorSchema,
  liveAgent,
  liveConfig,
  liveOpts,
  liveSpan,
  runLive,
  TINY_PROMPT,
} from "./harness.js";

const LIVE = hasCred("AI_GATEWAY_API_KEY");

/** A deliberately non-existent gateway model id so the FIRST hop fails with a real gateway error. */
const BAD_PRIMARY = { vendor: "openai", name: "gpt-does-not-exist-ever-live-test" } as const;

describe.skipIf(!LIVE)("L3 · failover against the live AI Gateway", () => {
  it(
    "recovers on the good fallback when the primary model id is rejected by the real gateway",
    async (ctx) =>
     runLive(ctx, async () => {
      const { sink, open } = liveSpan();
      // Primary is a bogus model id (real 4xx from the gateway); fallback is a cheap real model.
      const agent = liveAgent(
        liveConfig({ model: BAD_PRIMARY, routing: { fallbacks: [CHEAP_FALLBACK] } }),
        open,
      );

      const out = (await agent.generate(TINY_PROMPT, liveOpts() as never)) as {
        plan?: { color?: unknown };
        meta?: { offline?: boolean };
      };

      // The request still COMPLETED — served by the failover hop, not the dead primary.
      expect(out).toBeDefined();
      const parsed = await colorSchema["~standard"].validate(out.plan);
      expect(parsed.issues).toBeFalsy(); // a success result has no `issues`
      expect(out.meta?.offline).toBeUndefined();

      // The trace proves the recovery: the routed provider/model is the FALLBACK at hop 1, not hop 0.
      const span = sink.span!;
      expect(span.attrs["gateway.provider"]).toBe(CHEAP_FALLBACK.vendor);
      expect(span.attrs["gateway.model"]).toBe(CHEAP_FALLBACK.name);
      expect(span.attrs["gateway.fallback"]).toBe(1);
      expect(span.ended).toBe(true);
    }),
    60_000,
  );
});
