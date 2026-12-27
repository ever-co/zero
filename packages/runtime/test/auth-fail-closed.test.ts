/**
 * T045 (038-channels) — the EXHAUSTIVE fail-closed auth matrix (the security boundary).
 * @ever-zero/runtime · packages/runtime/test/auth-fail-closed.test.ts
 *
 * Covers the ordered `AuthStrategy` walk through `runAuthWalk` end-to-end + through the provider's
 * `accept`, exhaustively:
 *   - first-AUTHENTICATES         ⇒ ok (the principal flows; the handle is reached);
 *   - all-SKIP                    ⇒ 401, NO handle (auth never falls open to anonymous);
 *   - any-REJECT (short-circuits) ⇒ 401, NO handle, ATTRIBUTABLE (`reason`);
 *   - EMPTY strategy list         ⇒ 401 (never open — and the kind MUST NOT mount: assertAuthDeclared);
 *   - leading SKIP then REJECT    ⇒ 401 attributable (ordered evaluation, reject wins over later auth);
 * each 401 is attributable. This is the load-bearing FR-009 boundary (Principle 9). It complements
 * auth-walk.test.ts (the unit) by exercising the SAME walk through the provider accept arm — proving
 * the provider never creates a handle on a fail-closed result.
 *
 * Creds-free / offline-deterministic: scripted strategies + scripted AgentProvider + ALLOW_ALL_GATE;
 * the seam under build is never mocked. Native-generic phrasing (CON-001).
 */

import { describe, it, expect, vi } from "vitest";
import { makeOutput, ALLOW_ALL_GATE, type AgentProvider, type AuthStrategy, type Output } from "@ever-zero/core";
import { runAuthWalk, assertAuthDeclared } from "../src/channels/auth-walk.js";
import { createChannelBridge } from "../src/channels/bridge.js";
import { createDefaultChannelProvider } from "../src/channels/index.js";
import { createHttpKind } from "../src/channels/kinds/http.js";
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

const RAW = { method: "POST", url: "/x", headers: {}, body: "{}" };
const authenticates: AuthStrategy = { kind: "shared-secret", authenticate: () => ({ result: "authenticated", principal: { id: "u-ok" } }) };
const skips: AuthStrategy = { kind: "bearer", authenticate: () => ({ result: "skip" }) };
const rejects: AuthStrategy = { kind: "hmac", authenticate: () => ({ result: "reject", reason: "bad signature" }) };

/** Build a provider over a kind with the given walk; return whether a handle was reached + the result. */
async function acceptWith(strategies: readonly AuthStrategy[]) {
  let handled = false;
  const agent = scriptedAgent(scriptedOutput("ok"), () => (handled = true));
  const providers = makeProviders({ agent });
  const bridge = createChannelBridge(providers);
  const handleSpy = vi.spyOn(bridge, "handle");
  const kind = createHttpKind({ authStrategies: strategies });
  const provider = createDefaultChannelProvider(providers, { bridge, gate: ALLOW_ALL_GATE });
  await provider.register([kind], bridge);
  const result = await provider.accept("http", RAW);
  return { result, handled, handleSpy };
}

describe("038 channels — fail-closed auth matrix, the walk (T045, FR-009/P9)", () => {
  it("first-AUTHENTICATES ⇒ ok with the principal", async () => {
    const r = await runAuthWalk([authenticates], RAW);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.principal.id).toBe("u-ok");
  });

  it("all-SKIP ⇒ 401, attributable (never open)", async () => {
    const r = await runAuthWalk([skips, skips], RAW);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.status).toBe(401);
      expect(typeof r.reason).toBe("string");
      expect(r.reason!.length).toBeGreaterThan(0);
    }
  });

  it("any-REJECT ⇒ 401, attributable, short-circuiting a later authenticate", async () => {
    let laterCalled = false;
    const later: AuthStrategy = { kind: "x", authenticate: () => { laterCalled = true; return { result: "authenticated", principal: {} }; } };
    const r = await runAuthWalk([rejects, later], RAW);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.status).toBe(401);
      expect(r.reason).toContain("bad signature");
    }
    expect(laterCalled).toBe(false);
  });

  it("EMPTY strategy list ⇒ 401 (never open)", async () => {
    const r = await runAuthWalk([], RAW);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(401);
  });

  it("leading SKIP then REJECT ⇒ 401 attributable (reject wins over a later authenticate)", async () => {
    const r = await runAuthWalk([skips, rejects, authenticates], RAW);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.status).toBe(401);
      expect(r.reason).toContain("bad signature");
    }
  });

  it("an EMPTY-walk kind MUST NOT mount (assertAuthDeclared throws at construction)", () => {
    expect(() => createHttpKind({ authStrategies: [] })).toThrow();
    expect(() =>
      assertAuthDeclared({ name: "http", manifest: {}, authStrategies: [] } as unknown as Parameters<typeof assertAuthDeclared>[0]),
    ).toThrow();
  });
});

describe("038 channels — fail-closed auth matrix, the provider accept arm (T045)", () => {
  it("first-AUTHENTICATES ⇒ the handle is reached, ok", async () => {
    const { result, handled, handleSpy } = await acceptWith([skips, authenticates]);
    expect(result.ok).toBe(true);
    expect(handled).toBe(true);
    expect(handleSpy).toHaveBeenCalledTimes(1);
  });

  it("all-SKIP ⇒ 401 and NO handle (the bridge is never reached)", async () => {
    const { result, handled, handleSpy } = await acceptWith([skips, skips]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(401);
    expect(handled).toBe(false);
    expect(handleSpy).not.toHaveBeenCalled();
  });

  it("any-REJECT ⇒ 401 and NO handle, attributable", async () => {
    const { result, handled, handleSpy } = await acceptWith([rejects, authenticates]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(401);
      expect(result.reason).toContain("bad signature");
    }
    expect(handled).toBe(false);
    expect(handleSpy).not.toHaveBeenCalled();
  });

  // NEEDS-CLARIFICATION (T045/T048): an explicit, manifest-declared `allow-anonymous` opt-in for public
  // endpoints — `anonymous` is one ordered strategy in the walk AND requires `manifest.allowAnonymous`
  // (never silent). The walker treats `anonymous` as just another strategy today; the manifest-gated
  // enforcement of allow-anonymous is tracked at auth-walk.ts and routed to the spec Clarifications.
  it.todo("anonymous is permitted ONLY when manifest.allowAnonymous === true (explicit public opt-in)");
});
