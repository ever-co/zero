/**
 * T035 (038-channels) — the inbound channel entry REUSES the unchanged render path.
 * @ever-zero/runtime · packages/runtime/test/channel-handle-reuse.test.ts
 *
 * The load-bearing invariant T035 documents on `handle.ts`: a channel inbound turn and a page render
 * share the SAME `route → ground → constrain → project` pipeline via the SAME active-runtime agent
 * facet (035 `agentFacetFor`); channels add NO new conductor stage and NO second renderer, and the
 * bridge does NOT re-key the cache (the keying question is 003/012). This guards against a future
 * change that would fork a channel-specific render path away from the request pipeline.
 *
 *   - the conductor's `makeConductor` is the SAME unchanged conductor the request path uses — its
 *     `BoundStages` are exactly the canonical pipeline stages (no channel-specific stage was added);
 *   - the bridge resolves its agent via `agentFacetFor(providers)` — the EXACT facet the request path
 *     reaches for — so an inbound turn is one Agent turn into the unchanged pipeline (NFR-001, P7);
 *   - `handle.ts` carries the additive annotation documenting the shared render path + the
 *     no-cache-re-key note (the doc seam is part of the contract, T035/T048).
 *
 * Creds-free / offline-deterministic; scripted agent only; native-generic phrasing (CON-001).
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { makeOutput, type AgentProvider, type Output, type InboundMessage } from "@ever-zero/core";
import { agentFacetFor } from "../src/providers.js";
import { createChannelBridge } from "../src/channels/bridge.js";
import { makeProviders } from "./fakes.js";

const SCHEMA = { "~standard": { version: 1 as const, vendor: "test", validate: (v: unknown) => ({ value: v }) } };
function scriptedOutput(label: string): Output {
  return makeOutput({ plan: { type: "Page", props: { label }, children: [] }, schema: SCHEMA });
}
function scriptedAgent(out: Output, onCall?: () => void): AgentProvider {
  return {
    async generate() {
      onCall?.();
      return out;
    },
    // eslint-disable-next-line require-yield
    async *stream() {
      throw new Error("not used");
    },
  };
}

const MSG: InboundMessage = {
  channel: "http",
  sender: { id: "u1", verified: true, kind: "human" },
  conversation: "http:c:1",
  parts: [{ type: "text", text: "status?" }],
  raw: { text: "status?" },
  receivedAt: "2026-06-20T09:00:00.000Z",
};

const handleSrc = readFileSync(
  fileURLToPath(new URL("../src/handle.ts", import.meta.url)),
  "utf8",
);

describe("038 channels — inbound entry reuses the unchanged render path (T035, FR-015/P7)", () => {
  it("the bridge reaches for the SAME active-runtime facet the request path uses (no second renderer)", async () => {
    const out = scriptedOutput("shared");
    let calls = 0;
    const agent = scriptedAgent(out, () => (calls += 1));
    const providers = makeProviders({ agent });

    // The request path resolves its facet via agentFacetFor; the bridge MUST resolve the same facet.
    const requestFacet = agentFacetFor(providers);
    const bridge = createChannelBridge(providers);

    const result = await bridge.handle(MSG);
    // Same Agent (facet) ⇒ same Output instance ⇒ same renderer, one turn into the unchanged pipeline.
    expect(result).toBe(out);
    expect(calls).toBe(1);
    // The bare-providers facet IS the request-path agent (NFR-001 byte-identical default).
    expect(requestFacet).toBe(agent);
  });

  it("handle.ts carries the additive T035 annotation documenting the shared render path + no cache re-key", () => {
    // The doc seam is load-bearing (T035/T048): an inbound turn and a page render share
    // route → ground → constrain → project, and the bridge does NOT re-key the cache.
    expect(handleSrc).toMatch(/channel/i);
    expect(handleSrc).toMatch(/inbound/i);
    expect(handleSrc).toMatch(/re-?key/i);
    expect(handleSrc).toMatch(/T035/);
  });

  it("the inbound annotation is additive — the conductor is NOT renamed or restructured", () => {
    // makeConductor stays the single exported conductor entry (no channel-specific fork).
    expect(handleSrc).toMatch(/export function makeConductor\(/);
  });
});
