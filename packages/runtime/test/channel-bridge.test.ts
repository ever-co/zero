/**
 * T014 (038-channels) — the `ChannelBridge` threads a CLEARED message into the UNCHANGED pipeline.
 * @ever-zero/runtime · packages/runtime/test/channel-bridge.test.ts
 *
 * Asserts the concrete @ever-zero/runtime `ChannelBridge` + the default `ChannelProvider.accept` order:
 *   - the bridge threads a gate-cleared `InboundMessage` into the EXISTING request pipeline via the
 *     active runtime's agent FACET (035 `agentFacetFor`) and returns the SAME structured `Output`
 *     that facet produces — no second renderer, no new structure (FR-006/FR-015, P3/P7);
 *   - the SAME Agent (facet) handles the turn ⇒ the SAME `Output` instance;
 *   - the provider `accept` path runs the steps in order:
 *     receive → authenticate → verify → normalize → (gate) → handle → reply.
 *
 * Drives a SCRIPTED AgentProvider that returns a real `Output` (no model/network) + ALLOW_ALL_GATE
 * (the scripted gate fake). The bridge/provider under build are NEVER mocked — only the external gate
 * + agent facet are fakes. Creds-free / offline-deterministic. Native-generic phrasing (CON-001).
 */

import { describe, it, expect, vi } from "vitest";
import { makeOutput, ALLOW_ALL_GATE, type AgentProvider, type Output, type InboundMessage } from "@ever-zero/core";
import { createChannelBridge } from "../src/channels/bridge.js";
import { createDefaultChannelProvider } from "../src/channels/index.js";
import { createHttpKind } from "../src/channels/kinds/http.js";
import { makeProviders } from "./fakes.js";

const SCHEMA = { "~standard": { version: 1 as const, vendor: "test", validate: (v: unknown) => ({ value: v }) } };
function scriptedOutput(label: string): Output {
  return makeOutput({ plan: { type: "Page", props: { label }, children: [] }, schema: SCHEMA });
}

/** A scripted AgentProvider returning a real structured Output (no model, no network). */
function scriptedAgent(out: Output, onCall?: (p: unknown) => void): AgentProvider {
  return {
    async generate(p) {
      onCall?.(p);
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

describe("038 channels — ChannelBridge into the unchanged pipeline (T014, FR-006/FR-015)", () => {
  it("threads a cleared message through the agent FACET and returns the SAME Output", async () => {
    const out = scriptedOutput("reply");
    let calls = 0;
    const agent = scriptedAgent(out, () => (calls += 1));
    const providers = makeProviders({ agent });
    const bridge = createChannelBridge(providers);

    const result = await bridge.handle(MSG);
    expect(calls).toBe(1);
    expect(result).toBe(out); // same Agent ⇒ same Output (no second renderer)
  });

  it("uses the ACTIVE RUNTIME's facet (035) — the bare providers.agent decoy is never called", async () => {
    const out = scriptedOutput("facet");
    let facetCalls = 0;
    const facetAgent = scriptedAgent(out, () => (facetCalls += 1));
    const decoy = scriptedAgent(scriptedOutput("decoy"), () => {
      throw new Error("providers.agent must NOT be called when a runtime facet is active");
    });
    // A minimal native-shaped runtime whose requestFacet returns the recording facet agent.
    const guest = {
      capabilities: {
        request: true,
        sessions: { provided: false },
        channels: { provided: false },
        schedules: { provided: false },
      },
      async boot() {
        return { kind: "in-process" as const };
      },
      async attach() {},
      async teardown() {},
      requestFacet() {
        return facetAgent;
      },
    };
    const handle = await guest.boot();
    const providers = makeProviders({ agent: decoy, runtime: { provider: guest as never, handle } });
    const bridge = createChannelBridge(providers);

    const result = await bridge.handle(MSG);
    expect(facetCalls).toBe(1);
    expect(result).toBe(out);
  });

  it("provider.accept runs the steps in order: authenticate → verify → normalize → gate → handle → reply", async () => {
    const order: string[] = [];
    const out = scriptedOutput("ordered");
    const agent = scriptedAgent(out, () => order.push("handle"));
    const providers = makeProviders({ agent });
    const bridge = createChannelBridge(providers);

    const kind = createHttpKind({
      authStrategies: [
        {
          kind: "shared-secret",
          authenticate: () => {
            order.push("authenticate");
            return { result: "authenticated", principal: { id: "u1" } };
          },
        },
      ],
      onNormalize: () => order.push("normalize"),
      onReply: () => order.push("reply"),
    });
    // verify is optional for http; add one to assert ordering position when present.
    const kindWithVerify = {
      ...kind,
      verify: () => {
        order.push("verify");
        return true;
      },
    };

    const gate = {
      async check() {
        order.push("gate");
        return { allow: true } as const;
      },
    };

    const provider = createDefaultChannelProvider(providers, { bridge, gate });
    await provider.register([kindWithVerify], bridge);
    const result = await provider.accept("http", {
      method: "POST",
      url: "/channels/ping",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "hi" }),
    });

    expect(result.ok).toBe(true);
    expect(order).toEqual(["authenticate", "verify", "normalize", "gate", "handle", "reply"]);
  });

  it("a 401 from the auth walk yields NO handle (the bridge is never reached)", async () => {
    let handled = false;
    const agent = scriptedAgent(scriptedOutput("x"), () => (handled = true));
    const providers = makeProviders({ agent });
    const bridge = createChannelBridge(providers);
    const handleSpy = vi.spyOn(bridge, "handle");

    const kind = createHttpKind({
      authStrategies: [{ kind: "shared-secret", authenticate: () => ({ result: "reject", reason: "nope" }) }],
    });
    const provider = createDefaultChannelProvider(providers, { bridge, gate: ALLOW_ALL_GATE });
    await provider.register([kind], bridge);
    const result = await provider.accept("http", {
      method: "POST",
      url: "/channels/ping",
      headers: {},
      body: "{}",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(401);
    expect(handleSpy).not.toHaveBeenCalled();
    expect(handled).toBe(false);
  });
});
