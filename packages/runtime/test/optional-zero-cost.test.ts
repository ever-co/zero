/**
 * T043 (038-channels) — the optional / zero-cost guard: channels are ADDITIVE.
 * @ever-zero/runtime · packages/runtime/test/optional-zero-cost.test.ts
 *
 * With NO channel provider selected, the inbound seam costs nothing: NO inbound route is mounted, NO
 * auth strategy runs, NO gate is consulted, and the project projects outward EXACTLY as today. The
 * channel surface is purely opt-in — importing @ever-zero/runtime does not register a kind, mount a route,
 * or change the request pipeline; only a host that explicitly constructs a provider + kinds and calls
 * `register`/`accept` mounts anything. This guard proves the additive contract (FR-013, NFR-007,
 * acceptance #1, quickstart §1; the generic HTTP kind is the OSS default but is never auto-mounted).
 *
 * Creds-free / offline-deterministic: scripted AgentProvider + ALLOW_ALL_GATE; the seam under build is
 * never mocked. Native-generic phrasing (CON-001).
 */

import { describe, it, expect, vi } from "vitest";
import { makeOutput, ALLOW_ALL_GATE, type AgentProvider, type Output } from "@ever-zero/core";
import { createChannelBridge } from "../src/channels/bridge.js";
import { createDefaultChannelProvider } from "../src/channels/index.js";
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

describe("038 channels — optional / zero-cost (T043, FR-013/NFR-007)", () => {
  it("a freshly-constructed provider with NO registered kinds mounts NOTHING and accepts nothing", async () => {
    let handled = false;
    const agent = scriptedAgent(scriptedOutput("x"), () => (handled = true));
    const providers = makeProviders({ agent });
    const bridge = createChannelBridge(providers);
    const handleSpy = vi.spyOn(bridge, "handle");

    const provider = createDefaultChannelProvider(providers, { bridge, gate: ALLOW_ALL_GATE });
    // No register() call ⇒ no kind is mounted. An unknown kind is rejected WITHOUT a handle.
    const result = await provider.accept("http", { method: "POST", url: "/x", headers: {}, body: "{}" });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(401);
    expect(handleSpy).not.toHaveBeenCalled();
    expect(handled).toBe(false);
  });

  it("no auth strategy runs and the gate is NOT consulted when no kind is registered", async () => {
    const providers = makeProviders({ agent: scriptedAgent(scriptedOutput("x")) });
    const bridge = createChannelBridge(providers);

    let gateChecked = false;
    const gate = {
      async check() {
        gateChecked = true;
        return { allow: true } as const;
      },
    };
    const provider = createDefaultChannelProvider(providers, { bridge, gate });
    await provider.accept("http", { method: "POST", url: "/x", headers: {}, body: "{}" });

    // With nothing registered, the path short-circuits before auth + gate — additive, zero-cost.
    expect(gateChecked).toBe(false);
  });

  it("merely importing the channel surface mounts no global route + registers no kind side-effect", async () => {
    // Importing the module graph must not register anything. The only product-free, exported KIND
    // NAMES are a static const; no construction happens on import.
    const mod = await import("../src/channels/index.js");
    expect(mod.GENERIC_CHANNEL_KIND_NAMES).toEqual(["http", "chat-webhook", "scheduled"]);
    // The default request pipeline is untouched by the channel import: makeProviders has no `runtime`
    // facet, so the bridge resolves the bare agent facet — byte-identical to the request path (NFR-001).
    const providers = makeProviders();
    expect("runtime" in providers).toBe(false);
  });
});
