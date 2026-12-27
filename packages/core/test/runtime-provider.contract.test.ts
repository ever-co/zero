/**
 * Contract test for the 035 runtime seam — a value structurally satisfies `RuntimeProvider`.
 * @ever-zero/core · packages/core/test/runtime-provider.contract.test.ts
 *
 * Asserts the PRIMARY runtime attachment point (FR-001): the lifecycle (`boot`/`attach`/
 * `teardown`), a `requestFacet()` returning an `AgentProvider`-shaped capability (FR-002/FR-003),
 * and a `capabilities` descriptor (FR-013). No guest-runtime/vendor type leaks across the contract
 * (NFR-005). Acceptance #1/#2.
 */

import { describe, it, expect } from "vitest";
import type { RuntimeProvider, AgentRuntime } from "../src/index.js";
import { createNativeRuntime } from "../src/index.js";
import { makeFakeAgent } from "../test/fakes.js";
import { makeFakeGuestRuntime } from "./fixtures/runtime.js";

describe("RuntimeProvider contract (FR-001/FR-002/FR-013)", () => {
  it("a value satisfies RuntimeProvider: lifecycle + requestFacet + capabilities", () => {
    const rt: RuntimeProvider = makeFakeGuestRuntime();
    expect(typeof rt.boot).toBe("function");
    expect(typeof rt.attach).toBe("function");
    expect(typeof rt.teardown).toBe("function");
    expect(typeof rt.requestFacet).toBe("function");
    expect(rt.capabilities).toBeDefined();
    expect(rt.capabilities.request).toBe(true);
  });

  it("requestFacet returns an AgentProvider-shaped capability (generate/stream)", async () => {
    const rt = makeFakeGuestRuntime();
    const h = await rt.boot({ options: {}, secret: () => undefined });
    const facet = rt.requestFacet(h);
    expect(typeof facet.generate).toBe("function");
    expect(typeof facet.stream).toBe("function");
    const out = await facet.generate("hi");
    expect(out).toBeDefined();
  });

  it("AgentRuntime is an alias of RuntimeProvider (token-facing name)", () => {
    const rt: AgentRuntime = makeFakeGuestRuntime();
    const alsoRt: RuntimeProvider = rt;
    expect(alsoRt).toBe(rt);
  });

  it("the native runtime satisfies the same contract and hosts a plain AgentProvider", async () => {
    const agent = makeFakeAgent("native");
    const native: RuntimeProvider = createNativeRuntime(agent);
    expect(native.capabilities.request).toBe(true);
    const h = await native.boot({ options: {}, secret: () => undefined });
    // The native runtime returns the EXACT agent it was given (byte-identical hot path).
    expect(native.requestFacet(h)).toBe(agent);
  });
});
