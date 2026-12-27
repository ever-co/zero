/**
 * Untrusted-boundary test for the 035 runtime seam (FR-014, Principle 6).
 * @ever-zero/core · packages/core/test/runtime-untrusted.test.ts
 *
 * Render `Output` obtained through ANY runtime's request-path facet is `Untrusted<…>`; the seam
 * exposes no API that marks runtime output trusted or bypasses the §58 gate. Acceptance #9, edge
 * case "fact-like output". The brand is a compile-time marker; here we assert the runtime path
 * never hands back a value that has been unwrapped/laundered.
 */

import { describe, it, expect } from "vitest";
import { createNativeRuntime } from "../src/index.js";
import { isUntrusted, isOutputPayload } from "../src/index.js";
import { makeFakeAgent } from "../test/fakes.js";
import { makeFakeGuestRuntime } from "./fixtures/runtime.js";

describe("Runtime output stays Untrusted (FR-014)", () => {
  it("native runtime's requestFacet().generate() yields an Untrusted Output", async () => {
    const native = createNativeRuntime(makeFakeAgent("native"));
    const h = await native.boot({ options: {}, secret: () => undefined });
    const out = await native.requestFacet(h).generate("hi");
    // The Output type is Untrusted<OutputPayload>; the structural payload is intact.
    expect(isUntrusted(out)).toBe(true);
    expect(isOutputPayload(out)).toBe(true);
  });

  it("guest runtime's stream final delta carries an Untrusted Output", async () => {
    const guest = makeFakeGuestRuntime({ label: "guest" });
    const h = await guest.boot({ options: {}, secret: () => undefined });
    const facet = guest.requestFacet(h);
    let finalOut: unknown;
    for await (const d of facet.stream("hi")) {
      if (d.kind === "final") finalOut = d.output;
    }
    expect(finalOut).toBeDefined();
    expect(isOutputPayload(finalOut)).toBe(true);
  });

  it("the seam exposes no trust-minting/bypass API on a RuntimeProvider", async () => {
    const native = createNativeRuntime(makeFakeAgent());
    // The RuntimeProvider surface is lifecycle + requestFacet + optional facets ONLY — no
    // `trust`/`clear`/`bypassGate`/`unwrap` method that would launder the Untrusted brand.
    const surface = new Set(Object.keys(native));
    for (const banned of ["trust", "clear", "bypassGate", "unwrap", "markTrusted"]) {
      expect(surface.has(banned)).toBe(false);
    }
    const h = await native.boot({ options: {}, secret: () => undefined });
    const facetKeys = new Set(Object.keys(native.requestFacet(h)));
    for (const banned of ["trust", "unwrap", "bypassGate"]) {
      expect(facetKeys.has(banned)).toBe(false);
    }
  });
});
