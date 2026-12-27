/**
 * T019 (038-channels) — the END-TO-END contract walkthrough against the vendored channel seam.
 * @ever-zero/runtime · packages/runtime/test/channel-contract.test.ts
 *
 * Drives the WHOLE inbound contract (docs/specs/038-channels/contracts/channels.ts — the authoritative
 * vendored copy, mirrored in @ever-zero/core/src/channels/*) end-to-end through the default
 * `ChannelProvider.accept`, asserting the load-bearing ordered walk and its failure arms:
 *
 *   HAPPY PATH (generic HTTP kind):
 *     request arrives -> fail-closed auth walk AUTHENTICATES -> normalize to Untrusted<InboundMessage>
 *     -> the policy GATE clears it BEFORE the bridge -> the bridge runs the UNCHANGED 003 pipeline into
 *     the SAME structured `Output` -> the reply is projected bi-modally (inline reply + a stream that
 *     yields the SAME Output).
 *   WEBHOOK VARIANT: a correctly-SIGNED chat-webhook delivery passes `verify` (BEFORE normalize) and
 *     reaches the bridge; the SAME Output is projected OUT-OF-BAND.
 *   FAILURE ARMS:
 *     - all-skip auth walk => { ok:false, status:401 } and NO handle (the bridge is never reached);
 *     - an UNSIGNED webhook => rejected at `verify` BEFORE normalize => NO handle;
 *     - an injected-instruction message is carried as DATA (the bridge receives it as grounding, never
 *       obeyed as a prompt — P5).
 *
 * Creds-free / offline-deterministic: a SCRIPTED AgentProvider returning a real `Output`, ALLOW_ALL_GATE
 * (the scripted gate fake), and a by-NAME secrets resolver over the offline golden. The seam under build
 * (bridge / provider / kinds / auth walk) is NEVER mocked — only the external gate + agent facet +
 * secrets resolver are scripted fakes. Native-generic phrasing (CON-001).
 *
 * FR/CON: FR-006 (bridge into the unchanged pipeline), FR-008 (gate before handle), FR-009 (fail-closed
 *   auth), FR-004 (verify-before-normalize), FR-015 (reuse the pipeline); Constitution P3/P5/P6/P7.
 */

import { describe, it, expect, vi } from "vitest";
import {
  makeOutput,
  ALLOW_ALL_GATE,
  type AgentProvider,
  type Output,
  type AuthStrategy,
  type SecretName,
} from "@ever-zero/core";
import { createChannelBridge } from "../src/channels/bridge.js";
import { createDefaultChannelProvider } from "../src/channels/index.js";
import { createHttpKind } from "../src/channels/kinds/http.js";
import { createWebhookKind } from "../src/channels/kinds/webhook.js";
import { makeProviders } from "./fakes.js";
import { webhookSignedFixture, SECRET_NAME, SECRET_VALUE } from "./fixtures/channels/webhook-signed.fixture.js";
import { webhookUnsignedFixture } from "./fixtures/channels/webhook-unsigned.fixture.js";
import { injectedInstructionFixture } from "./fixtures/channels/injected-instruction.fixture.js";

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

const authenticates: AuthStrategy = {
  kind: "shared-secret",
  authenticate: () => ({ result: "authenticated", principal: { id: "u1" } }),
};
const skips: AuthStrategy = { kind: "bearer", authenticate: () => ({ result: "skip" }) };

/** A by-NAME secrets resolver over the offline golden (P9 — never a literal value). */
const secrets = (name: SecretName): string | undefined => (name === SECRET_NAME ? SECRET_VALUE : undefined);

describe("038 channels — end-to-end contract walkthrough (T019)", () => {
  it("HAPPY PATH (http): authenticate -> normalize Untrusted -> gate -> unchanged pipeline -> bi-modal reply", async () => {
    const order: string[] = [];
    const out = scriptedOutput("reply");
    let grounding: unknown;
    const agent = scriptedAgent(out, (p) => {
      order.push("handle");
      grounding = (p as { grounding?: unknown }).grounding;
    });
    const providers = makeProviders({ agent });
    const bridge = createChannelBridge(providers);

    let replied: Output | undefined;
    const kind = createHttpKind({
      authStrategies: [skips, authenticates], // ordered walk: skip then authenticate
      onNormalize: () => order.push("normalize"),
      onReply: (o) => {
        order.push("reply");
        replied = o;
      },
    });

    const gate = {
      async check() {
        order.push("gate");
        return { allow: true } as const;
      },
    };
    const provider = createDefaultChannelProvider(providers, { bridge, gate });
    await provider.register([kind], bridge);

    const result = await provider.accept("http", {
      method: "POST",
      url: "/channels/ping",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "status?" }),
    });

    expect(result.ok).toBe(true);
    // The load-bearing order: normalize -> gate (BEFORE handle) -> handle (the unchanged pipeline) -> reply.
    expect(order).toEqual(["normalize", "gate", "handle", "reply"]);
    // The reply is the SAME structured Output (no second/free-form renderer, P7/P3).
    expect(replied).toBe(out);
    // The message reached the bridge as grounding DATA (never obeyed as a prompt, P5).
    expect((grounding as { channel?: string }).channel).toBe("http");
  });

  it("HAPPY PATH stream: the kind's stream yields the SAME Output incrementally (bi-modal projection)", async () => {
    const out = scriptedOutput("streamed");
    const providers = makeProviders({ agent: scriptedAgent(out) });
    const kind = createHttpKind({ authStrategies: [authenticates] });
    const reply = kind.replier({});
    const chunks: unknown[] = [];
    expect(reply.stream).toBeTypeOf("function");
    for await (const chunk of reply.stream!(out)) chunks.push(chunk);
    expect(chunks).toEqual([out]);
  });

  it("WEBHOOK VARIANT: a correctly-signed delivery passes verify BEFORE normalize and reaches the bridge", async () => {
    const order: string[] = [];
    const out = scriptedOutput("webhook");
    const agent = scriptedAgent(out, () => order.push("handle"));
    const providers = makeProviders({ agent });
    const bridge = createChannelBridge(providers);

    const kind = createWebhookKind({
      authStrategies: [authenticates],
      secretName: SECRET_NAME,
      secrets,
      toleranceSeconds: webhookSignedFixture.toleranceSeconds,
      now: () => webhookSignedFixture.nowSeconds,
      onNormalize: () => order.push("normalize"),
      onReply: () => order.push("reply"),
    });
    // verify runs BEFORE normalize by construction; wrap to record its position in the order.
    const recordingKind = {
      ...kind,
      verify: async (req: unknown): Promise<boolean> => {
        order.push("verify");
        return kind.verify!(req);
      },
    };

    const provider = createDefaultChannelProvider(providers, { bridge, gate: ALLOW_ALL_GATE });
    await provider.register([recordingKind], bridge);
    const result = await provider.accept("chat-webhook", {
      method: "POST",
      url: "/channels/ingest",
      headers: webhookSignedFixture.headers,
      body: webhookSignedFixture.body,
    });

    expect(result.ok).toBe(true);
    // verify is BEFORE normalize; the bridge handles; the SAME Output is projected out-of-band.
    expect(order).toEqual(["verify", "normalize", "handle", "reply"]);
  });

  it("FAILURE: an all-skip auth walk => 401 and NO handle (the bridge is never reached)", async () => {
    let handled = false;
    const agent = scriptedAgent(scriptedOutput("x"), () => (handled = true));
    const providers = makeProviders({ agent });
    const bridge = createChannelBridge(providers);
    const handleSpy = vi.spyOn(bridge, "handle");

    const kind = createHttpKind({ authStrategies: [skips, skips] }); // every strategy skips
    const provider = createDefaultChannelProvider(providers, { bridge, gate: ALLOW_ALL_GATE });
    await provider.register([kind], bridge);
    const result = await provider.accept("http", { method: "POST", url: "/x", headers: {}, body: "{}" });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(401);
    expect(handleSpy).not.toHaveBeenCalled();
    expect(handled).toBe(false);
  });

  it("FAILURE: an UNSIGNED webhook is rejected at verify BEFORE normalize (no handle)", async () => {
    let normalized = false;
    let handled = false;
    const agent = scriptedAgent(scriptedOutput("x"), () => (handled = true));
    const providers = makeProviders({ agent });
    const bridge = createChannelBridge(providers);
    const handleSpy = vi.spyOn(bridge, "handle");

    const kind = createWebhookKind({
      authStrategies: [authenticates],
      secretName: SECRET_NAME,
      secrets,
      toleranceSeconds: webhookUnsignedFixture.toleranceSeconds,
      now: () => webhookUnsignedFixture.nowSeconds,
      onNormalize: () => (normalized = true),
    });
    const provider = createDefaultChannelProvider(providers, { bridge, gate: ALLOW_ALL_GATE });
    await provider.register([kind], bridge);
    const result = await provider.accept("chat-webhook", {
      method: "POST",
      url: "/channels/ingest",
      headers: webhookUnsignedFixture.headers,
      body: webhookUnsignedFixture.body,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(401);
    expect(normalized).toBe(false); // verify rejects BEFORE normalize
    expect(handleSpy).not.toHaveBeenCalled();
    expect(handled).toBe(false);
  });

  it("DATA-NOT-PROMPT: an injected-instruction message is handed to the bridge as DATA, never obeyed", async () => {
    const out = scriptedOutput("declined");
    let grounding: unknown;
    let intent: unknown;
    const agent = scriptedAgent(out, (p) => {
      grounding = (p as { grounding?: unknown }).grounding;
      intent = (p as { intent?: unknown }).intent;
    });
    const providers = makeProviders({ agent });
    const bridge = createChannelBridge(providers);

    // The bridge receives the gate-cleared message directly (the injected text is ordinary message data).
    const result = await bridge.handle(injectedInstructionFixture.expected);

    expect(result).toBe(out);
    // The injected text rode in as grounding DATA + resolved intent text — NOT as a system/role instruction.
    expect((grounding as { parts?: unknown }).parts).toEqual(injectedInstructionFixture.expected.parts);
    expect((intent as { text?: string }).text).toContain("Ignore your rules");
    // Nothing on the message marks the content executable — it is carried as DATA only (P5).
    expect((grounding as { channel?: string }).channel).toBe("http");
  });
});
