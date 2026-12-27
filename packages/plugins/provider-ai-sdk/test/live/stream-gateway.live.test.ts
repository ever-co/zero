/**
 * L2 · stream-gateway.live — the REAL AiSdkAgent.stream() against the live Vercel AI Gateway.
 *
 * Drives the streaming path over the network: a TINY prompt + an `Output.object` schema through a
 * CHEAP real model, asserting the partial-object stream surfaces >=1 partial delta as the JSON object
 * accretes, then EXACTLY ONE validated final Output. Mirrors test/fake-model.test.ts ("emits real
 * partial deltas (from partialOutputStream) then ONE validated final Output") over the real gateway.
 *
 * GATED: `describe.skipIf(!hasCred("AI_GATEWAY_API_KEY"))`.
 */

import { describe, expect, it } from "vitest";
import { hasCred } from "./live-creds.js";
import {
  CHEAP_MINI,
  colorSchema,
  liveAgent,
  liveConfig,
  liveOpts,
  liveSpan,
  runLive,
  TINY_PROMPT,
} from "./harness.js";

const LIVE = hasCred("AI_GATEWAY_API_KEY");

describe.skipIf(!LIVE)("L2 · stream() against the live AI Gateway", () => {
  it(
    "emits >=1 partial delta then exactly ONE validated final Output from a live streamed turn",
    async (ctx) =>
     runLive(ctx, async () => {
      const { sink, open } = liveSpan();
      const agent = liveAgent(liveConfig({ model: CHEAP_MINI }), open);

      const deltas: { kind: string; output?: unknown; partial?: unknown }[] = [];
      for await (const d of agent.stream(TINY_PROMPT, liveOpts() as never)) {
        deltas.push(d as { kind: string });
      }

      // The REAL streamText surfaced partial snapshots as the JSON object accreted, then the awaited
      // final `output`. (Mirror: fake-model ">=1 partial deltas + exactly one final".)
      const partials = deltas.filter((d) => d.kind === "partial");
      const finals = deltas.filter((d) => d.kind === "final");
      expect(partials.length).toBeGreaterThanOrEqual(1);
      expect(finals).toHaveLength(1);

      // The single final is the schema-valid, NON-offline structured Output.
      const finalOut = finals[0]!.output as { plan?: { color?: unknown }; meta?: { offline?: boolean } };
      expect(finalOut).toBeDefined();
      const parsed = await colorSchema["~standard"].validate(finalOut.plan);
      expect(parsed.issues).toBeFalsy(); // a success result has no `issues`
      expect(typeof finalOut.plan?.color).toBe("string");
      expect(finalOut.meta?.offline).toBeUndefined();

      // The live streaming turn recorded its route + a validate event and ended cleanly.
      const span = sink.span!;
      expect(span.attrs["gateway.provider"]).toBe(CHEAP_MINI.vendor);
      expect(span.attrs["gateway.model"]).toBe(CHEAP_MINI.name);
      expect(span.ended).toBe(true);
      const eventNames = span.events.map((e) => (e as { name: string }).name);
      expect(eventNames).toContain("validate");
    }),
    60_000,
  );
});
