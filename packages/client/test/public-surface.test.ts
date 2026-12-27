/**
 * @ever-zero/client · U2 (Phase A setup) — the public barrel exposes EXACTLY the contract surface.
 *
 * Feature: 040-client-sdk (FR-014). Pins the runtime VALUE exports of src/index.ts against the
 * vendored-and-authoritative contract (docs/specs/040-client-sdk/contracts/client-sdk.ts): the
 * factory `createEverClient` and the locally-minted `ClientTransportRef` token (id
 * "ever.client.transport"). The interface/type members are compile-time only (verified by
 * typecheck), so this test pins the values + nothing extraneous leaks at runtime.
 */

import { describe, it, expect } from "vitest";
import * as client from "@ever-zero/client";
import { ClientTransportRef, createEverClient } from "@ever-zero/client";

describe("public surface (FR-014)", () => {
  it("exports the factory createEverClient as a function", () => {
    expect(createEverClient).toBeTypeOf("function");
  });

  it("exports ClientTransportRef minted with id 'ever.client.transport'", () => {
    expect(ClientTransportRef).toBeDefined();
    expect(ClientTransportRef.id).toBe("ever.client.transport");
  });

  it("the token is frozen (its id is immutable after definition)", () => {
    expect(Object.isFrozen(ClientTransportRef)).toBe(true);
  });

  it("leaks NO extra runtime values beyond the contract's value exports", () => {
    const runtimeValueExports = Object.keys(client).sort();
    expect(runtimeValueExports).toEqual(["ClientTransportRef", "createEverClient"]);
  });

  it("createEverClient returns an object carrying the full method surface", () => {
    const c = createEverClient({ baseUrl: "http://localhost:3000" });
    expect(c.fetch).toBeTypeOf("function");
    expect(c.stream).toBeTypeOf("function");
    expect(c.session).toBeTypeOf("function");
    expect(c.info).toBeTypeOf("function");
  });
});
