/**
 * T007 · `ChannelProviderRef` token-mint + cardinality test (038-channels, FR-002).
 * @ever-zero/core · packages/core/test/channels/channel-token.test.ts
 *
 * `ChannelProviderRef` is minted via `defineToken<ChannelProvider>('@ever-zero/core:channel-provider')`,
 * is phantom-typed exactly like the existing seam refs (`AgentProviderRef`/`AgentRuntimeRef`/...),
 * carries the established `@ever-zero/core:` id convention (NOT the contract doc's illustrative
 * 'ever.channel'), and is additive — minting it removes/renames nothing. ONE `ChannelProvider`
 * wins per environment. A structurally-wrong provider is a COMPILE error (negative-type fixture
 * `channels/contract-types.test-d.ts`, gated by tsconfig.test.json). Creds-free, offline.
 */

import { describe, it, expect } from "vitest";
import {
  ChannelProviderRef,
  AgentProviderRef,
  AgentRuntimeRef,
  GroundingProviderRef,
  DecodeBackendRef,
  type ChannelProvider,
  type ProviderRef,
} from "../../src/index.js";

describe("ChannelProviderRef token mint (FR-002)", () => {
  it("is a phantom-typed ProviderRef with the @ever-zero/core: id convention", () => {
    expect(ChannelProviderRef).toBeDefined();
    expect(typeof ChannelProviderRef.id).toBe("string");
    expect(ChannelProviderRef.id).toBe("@ever-zero/core:channel-provider");
    // runtime shape is just { id } — phantom field is type-only and frozen.
    expect(Object.isFrozen(ChannelProviderRef)).toBe(true);
  });

  it("typechecks as ProviderRef<ChannelProvider> (the seam socket the kernel resolves)", () => {
    // Pure type-level assertion: the ref's provided type is exactly ChannelProvider.
    const ref: ProviderRef<ChannelProvider> = ChannelProviderRef;
    expect(ref.id).toBe("@ever-zero/core:channel-provider");
  });

  it("is ONE socket per environment, distinct from every existing seam token (additive)", () => {
    const ids = new Set([
      AgentProviderRef.id,
      AgentRuntimeRef.id,
      GroundingProviderRef.id,
      DecodeBackendRef.id,
      ChannelProviderRef.id,
    ]);
    // five DISTINCT sockets — the channel token did not shadow or rename an existing one.
    expect(ids.size).toBe(5);
    expect(AgentProviderRef.id).toBe("@ever-zero/core:agent-provider");
    expect(AgentRuntimeRef.id).toBe("@ever-zero/core:agent-runtime");
  });

  it("a structurally-valid ChannelProvider is accepted by the token's provided type", () => {
    // A minimal, structurally-correct provider compiles against ChannelProvider (one-per-env).
    const provider: ChannelProvider = {
      name: "generic",
      register: () => {},
      accept: async () => ({ ok: false, status: 401 }),
    };
    expect(provider.name).toBe("generic");
  });
});
