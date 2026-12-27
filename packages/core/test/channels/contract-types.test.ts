/**
 * T007/T009/T010/T012 — compile-time contract-type fixtures for the vendored 038 channel surface
 * (native, generic phrasing — NO messaging-product / guest-runtime name).
 * @ever-zero/core · packages/core/test/channels/contract-types.test.ts
 *
 * Asserts the VENDORED authoritative type names compile and carry their load-bearing invariants,
 * with `// @ts-expect-error` negatives as the compile-time proof that the shape rejects mistakes:
 *  - `ChannelProviderRef` is `ProviderRef<ChannelProvider>` — a structurally-wrong provider does
 *    NOT satisfy the seam (T007);
 *  - `InboundMessage` requires its six transport-neutral fields; `MessagePart` is a CLOSED union
 *    (T009);
 *  - `UntrustedInboundMessage` is the branded `Untrusted<InboundMessage>` — a raw message is not
 *    assignable, so the bridge cannot receive un-gated input (T010);
 *  - `ChannelManifest.secrets` are NAMES (string) and every field is optional (T012).
 *
 * Gated by `tsconfig.test.json` (T049 negative-type CI hook): if any `@ts-expect-error` stops
 * erroring, tsc fails the build. Pure / IO-free — types + the frozen token only.
 */

import { describe, it, expect } from "vitest";
import { ChannelProviderRef } from "../../src/index.js";
import type {
  ProviderRef,
  ChannelProvider,
  ChannelKind,
  ChannelManifest,
  AuthStrategy,
  AuthOutcome,
  ChannelAuthResult,
  ChannelPrincipal,
  ChannelGuards,
  InboundMessage,
  UntrustedInboundMessage,
  MessagePart,
  ConversationRef,
  SecretName,
  HttpMethod,
  ChannelKindName,
  ChannelReply,
  ChannelBridge,
} from "../../src/index.js";

describe("T007 · ChannelProviderRef is ProviderRef<ChannelProvider> (single winner)", () => {
  it("the token is frozen, phantom-typed, under the @ever-zero/core: id convention", () => {
    const ref: ProviderRef<ChannelProvider> = ChannelProviderRef;
    expect(ref.id).toBe("@ever-zero/core:channel-provider");
    expect(Object.isFrozen(ChannelProviderRef)).toBe(true);
  });

  it("a structurally-wrong provider is a COMPILE error (not a ChannelProvider)", () => {
    // @ts-expect-error — missing `register`/`accept`; `name` must be a string.
    const bad: ChannelProvider = { name: 123 };
    expect(bad).toBeDefined();

    const good: ChannelProvider = {
      name: "generic",
      register: () => {},
      accept: async () => ({ ok: false, status: 401 }),
    };
    expect(good.name).toBe("generic");
  });
});

describe("T009 · InboundMessage requires its six transport-neutral fields", () => {
  it("a complete message compiles; an incomplete one is a COMPILE error", () => {
    const ok: InboundMessage = {
      channel: "http",
      sender: { id: "u", verified: false, kind: "human" },
      conversation: "c1" satisfies ConversationRef,
      parts: [{ type: "text", text: "x" }] satisfies readonly MessagePart[],
      raw: {},
      receivedAt: "2026-06-21T00:00:00.000Z",
    };
    expect(ok.channel).toBe("http");

    // @ts-expect-error — missing required `conversation`/`parts`/`raw`/`receivedAt`.
    const missing: InboundMessage = { channel: "http", sender: { verified: false } };
    expect(missing).toBeDefined();
  });

  it("MessagePart is a CLOSED union — an unknown variant is a COMPILE error", () => {
    const text: MessagePart = { type: "text", text: "x" };
    expect(text.type).toBe("text");
    // @ts-expect-error — "audio" is not a member of the closed text|data|ref union.
    const bad: MessagePart = { type: "audio", samples: [] };
    expect(bad).toBeDefined();
  });
});

describe("T010 · UntrustedInboundMessage gate-before-bridge brand discipline", () => {
  it("a raw InboundMessage is NOT assignable where the branded type is required", () => {
    const raw: InboundMessage = {
      channel: "http",
      sender: { verified: true },
      conversation: "c",
      parts: [],
      raw: null,
      receivedAt: "2026-06-21T00:00:00.000Z",
    };
    // @ts-expect-error — a plain message lacks the Untrusted brand; it cannot stand in for it.
    const branded: UntrustedInboundMessage = raw;
    expect(branded).toBeDefined();
  });

  it("ChannelGuards.assertGated maps the branded message to a plain InboundMessage", () => {
    const guards: Pick<ChannelGuards, "assertGated"> = {
      assertGated: (m) => m as InboundMessage,
    };
    expect(typeof guards.assertGated).toBe("function");
  });
});

describe("T012 · ChannelManifest least-privilege shape (names only, all optional)", () => {
  it("secrets are NAMES (string) and every field is optional", () => {
    const minimal: ChannelManifest = {};
    expect(minimal).toBeDefined();

    const full: ChannelManifest = {
      routes: ["/inbound"],
      network: ["host.test"],
      secrets: ["SIGNING_SECRET" satisfies SecretName],
      allowAnonymous: true,
    };
    expect(full.secrets?.[0]).toBe("SIGNING_SECRET");

    // @ts-expect-error — `routes` must be string[], not a number.
    const bad: ChannelManifest = { routes: 5 };
    expect(bad).toBeDefined();
  });
});

describe("contract surface — auth / kind / bridge types compile", () => {
  it("the ordered fail-closed auth walk types compile", () => {
    const principal: ChannelPrincipal = { id: "u", claims: { role: "admin" } };
    const authed: AuthOutcome = { result: "authenticated", principal };
    const skip: AuthOutcome = { result: "skip" };
    const reject: AuthOutcome = { result: "reject", reason: "bad sig" };
    const strat: AuthStrategy = { kind: "shared-secret", authenticate: () => skip };
    const ok: ChannelAuthResult = { ok: true, principal };
    const fail: ChannelAuthResult = { ok: false, status: 401, reason: "all-skip" };
    expect([authed.result, reject.result, strat.kind, ok.ok, fail.status]).toEqual([
      "authenticated",
      "reject",
      "shared-secret",
      true,
      401,
    ]);
  });

  it("a ChannelKind + ChannelBridge + ChannelReply compile structurally", () => {
    const name: ChannelKindName = "http";
    const methods: readonly HttpMethod[] = ["POST"];
    const reply: ChannelReply = { reply: () => {} };
    const kind: ChannelKind = {
      name,
      methods,
      manifest: { routes: ["/inbound"] },
      authStrategies: [{ kind: "anonymous", authenticate: () => ({ result: "skip" }) }],
      normalize: (): InboundMessage => ({
        channel: "http",
        sender: { verified: false },
        conversation: "c",
        parts: [],
        raw: null,
        receivedAt: "2026-06-21T00:00:00.000Z",
      }),
      replier: () => reply,
    };
    const bridge: ChannelBridge = {
      handle: async () => {
        throw new Error("not implemented in fixture");
      },
    };
    expect([kind.name, typeof bridge.handle]).toEqual(["http", "function"]);
  });
});
