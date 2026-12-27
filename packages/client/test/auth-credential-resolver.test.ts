/**
 * @ever-zero/client · src/auth.ts — credential resolution BY NAME, LAZILY at request time (P9, FR-005).
 *
 * Feature: 040-client-sdk. `makeCredentialResolver` is the real seam `createEverClient` wires into the
 * default transport (`client.ts` → `makeCredentialResolver(config.authTokenRef)`), but the existing
 * suites never set `authTokenRef`, so the lazy env-read path was uncovered. This suite drives the REAL
 * resolver and asserts:
 *  - a no-op resolver (returns undefined) when `authTokenRef` is omitted — the creds-free open default;
 *  - the value is read from `process.env[name]` on EACH call (not captured at construct), so a secret
 *    rotated/cleared mid-life is observed — and is never stored on the resolver object (P9, NFR-005);
 *  - an unset name resolves to undefined (the deployment surface, not the SDK, decides 401).
 */

import { describe, it, expect, afterEach } from "vitest";
import { makeCredentialResolver } from "../src/auth.js";

const NAME = "EVER_TEST_TOKEN_xq";

afterEach(() => {
  delete process.env[NAME];
});

describe("makeCredentialResolver (P9 — secrets by name, lazy)", () => {
  it("returns undefined for every call when authTokenRef is omitted (creds-free default)", () => {
    const resolve = makeCredentialResolver(undefined);
    expect(resolve()).toBeUndefined();
    // even with an unrelated env var set, an omitted ref stays no-op.
    process.env[NAME] = "ignored";
    expect(resolve()).toBeUndefined();
  });

  it("reads the named credential from process.env at call time", () => {
    process.env[NAME] = "live-secret";
    const resolve = makeCredentialResolver(NAME);
    expect(resolve()).toBe("live-secret");
  });

  it("re-reads the env on EACH call so a rotated/cleared value is observed (not captured)", () => {
    const resolve = makeCredentialResolver(NAME);
    expect(resolve()).toBeUndefined(); // name unset → undefined (deployment decides 401)

    process.env[NAME] = "first";
    expect(resolve()).toBe("first");

    process.env[NAME] = "rotated";
    expect(resolve()).toBe("rotated");

    delete process.env[NAME];
    expect(resolve()).toBeUndefined();
  });

  it("never exposes the secret on the resolver object itself (P9)", () => {
    process.env[NAME] = "do-not-store";
    const resolve = makeCredentialResolver(NAME);
    // The function exposes no enumerable secret-bearing properties; the value lives only in the closure.
    expect(JSON.stringify(Object.keys(resolve))).not.toContain("do-not-store");
    expect(Object.values(resolve as unknown as Record<string, unknown>)).not.toContain("do-not-store");
  });
});
