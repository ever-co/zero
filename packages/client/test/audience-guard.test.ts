/**
 * @ever-zero/client · src/audience.ts — the four-audience union guard (P7).
 *
 * Feature: 040-client-sdk. `AUDIENCES` + `isAudience` are the runtime restatement of the bi-modal
 * contract (P7): every audience is a projection of the SAME plan at the SAME stable URL; there is no
 * fifth representation. The module-layout guard pins the SOURCE text; this suite exercises the REAL
 * runtime guard so the behavior (not just the spelling) is covered.
 */

import { describe, it, expect } from "vitest";
import { AUDIENCES, isAudience, type Audience } from "../src/audience.js";

describe("AUDIENCES + isAudience (P7 — exactly four projections, no fifth)", () => {
  it("AUDIENCES is exactly html|markdown|json|mcp (order pinned)", () => {
    expect(AUDIENCES).toEqual(["html", "markdown", "json", "mcp"]);
  });

  it("isAudience accepts each of the four recognised audiences", () => {
    for (const a of AUDIENCES) {
      expect(isAudience(a)).toBe(true);
    }
  });

  it("isAudience rejects an unknown string (no fifth representation)", () => {
    expect(isAudience("pdf")).toBe(false);
    expect(isAudience("HTML")).toBe(false); // case-sensitive
    expect(isAudience("")).toBe(false);
  });

  it("isAudience rejects non-string values", () => {
    expect(isAudience(undefined)).toBe(false);
    expect(isAudience(null)).toBe(false);
    expect(isAudience(0)).toBe(false);
    expect(isAudience({})).toBe(false);
    expect(isAudience(["html"])).toBe(false);
  });

  it("narrows the type for downstream use (compile-time contract, exercised at runtime)", () => {
    const value: unknown = "markdown";
    if (isAudience(value)) {
      const a: Audience = value; // type narrows to Audience
      expect(a).toBe("markdown");
    } else {
      throw new Error("expected 'markdown' to be a valid audience");
    }
  });
});
