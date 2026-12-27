/**
 * T011 (038-channels) — the ordered, FAIL-CLOSED auth walk (`runAuthWalk`) is the security boundary.
 * @ever-zero/runtime · packages/runtime/test/auth-walk.test.ts
 *
 * Drives the U2 scripted `auth-walk.fixture.ts` strategies (authenticate / skip / reject) against the
 * concrete @ever-zero/runtime auth walker and asserts the security boundary:
 *   - a strategy that AUTHENTICATES first wins (its principal is the result);
 *   - the walk is ORDERED — the FIRST authenticate wins even when a later one would too;
 *   - ALL-SKIP ⇒ `{ ok: false, status: 401 }` with NO handle (auth never falls open to anonymous);
 *   - ANY-REJECT ⇒ `{ ok: false, status: 401 }`, attributable (`reason`), short-circuiting the walk;
 *   - an EMPTY strategy list ⇒ 401 (a kind with no auth MUST NOT mount; assertAuthDeclared).
 *
 * Creds-free / offline-deterministic: the strategies are scripted fakes of the seam @ever-zero/runtime
 * CONSUMES (the auth walk under build is never mocked). Native-generic phrasing (CON-001).
 */

import { describe, it, expect } from "vitest";
import { runAuthWalk, assertAuthDeclared } from "../src/channels/auth-walk.js";
import type { AuthStrategy, AuthOutcome } from "@ever-zero/core";
import {
  authWalkFixtures,
  emptyAuthStrategies,
  anonymousStrategy,
} from "./fixtures/channels/auth-walk.fixture.js";

const RAW = { method: "POST", url: "/x", headers: {}, body: "" };

function strategyOf(label: string): AuthStrategy {
  const f = authWalkFixtures.find((x) => x.label.startsWith(label));
  if (!f) throw new Error(`fixture not found: ${label}`);
  return f.strategy as unknown as AuthStrategy;
}

describe("038 channels — runAuthWalk (T011, FR-009)", () => {
  it("the first strategy that authenticates wins and yields its principal", async () => {
    const result = await runAuthWalk([strategyOf("authenticates")], RAW);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.principal.id).toBe("user-42");
  });

  it("is ORDERED — the FIRST authenticate wins, short-circuiting later strategies", async () => {
    let secondCalled = false;
    const first: AuthStrategy = {
      kind: "shared-secret",
      authenticate: (): AuthOutcome => ({ result: "authenticated", principal: { id: "first" } }),
    };
    const second: AuthStrategy = {
      kind: "bearer",
      authenticate: (): AuthOutcome => {
        secondCalled = true;
        return { result: "authenticated", principal: { id: "second" } };
      },
    };
    const result = await runAuthWalk([first, second], RAW);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.principal.id).toBe("first");
    expect(secondCalled).toBe(false);
  });

  it("a leading SKIP falls through to a later AUTHENTICATE (ordered walk)", async () => {
    const result = await runAuthWalk([strategyOf("skips"), strategyOf("authenticates")], RAW);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.principal.id).toBe("user-42");
  });

  it("ALL-SKIP ⇒ 401 with NO handle (auth NEVER falls open to anonymous)", async () => {
    const allSkip: AuthStrategy = { kind: "bearer", authenticate: () => ({ result: "skip" }) };
    const result = await runAuthWalk([allSkip, allSkip], RAW);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(401);
  });

  it("ANY-REJECT ⇒ 401, attributable (reason), short-circuiting the walk", async () => {
    let laterCalled = false;
    const later: AuthStrategy = {
      kind: "shared-secret",
      authenticate: () => {
        laterCalled = true;
        return { result: "authenticated", principal: {} };
      },
    };
    const result = await runAuthWalk([strategyOf("rejects"), later], RAW);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(401);
      expect(typeof result.reason).toBe("string");
      expect(result.reason).toContain("bad shared secret");
    }
    expect(laterCalled).toBe(false);
  });

  it("an EMPTY strategy list ⇒ 401 (no auth means no handle, never open)", async () => {
    const result = await runAuthWalk(emptyAuthStrategies as unknown as AuthStrategy[], RAW);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(401);
  });

  it("assertAuthDeclared throws for a kind with an EMPTY authStrategies list (MUST NOT mount)", () => {
    expect(() =>
      assertAuthDeclared({
        name: "http",
        manifest: {},
        authStrategies: emptyAuthStrategies,
      } as unknown as Parameters<typeof assertAuthDeclared>[0]),
    ).toThrow();
    // A non-empty list passes.
    expect(() =>
      assertAuthDeclared({
        name: "http",
        manifest: {},
        authStrategies: [anonymousStrategy],
      } as unknown as Parameters<typeof assertAuthDeclared>[0]),
    ).not.toThrow();
  });

  it("anonymous is an EXPLICIT public opt-in — it authenticates only as one ordered strategy", async () => {
    // `anonymous` is NOT silent default-accept: it is an explicit strategy in the ordered walk.
    const result = await runAuthWalk([anonymousStrategy as unknown as AuthStrategy], RAW);
    expect(result.ok).toBe(true);
  });
});
