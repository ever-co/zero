/**
 * @ever-zero/client · U4 (Phase C) — the spec file-layout modules exist and carry the contract surface.
 *
 * Feature: 040-client-sdk (T015-T018, the plan.md file layout). The implementation surface is the
 * vendored-and-authoritative contract (docs/specs/040-client-sdk/contracts/client-sdk.ts); U4 lands
 * it across the plan.md modules. This guard pins that the spec-named modules
 * (`src/audience.ts`, `src/result.ts`, `src/errors.ts`) exist and re-export the same authoritative
 * symbols the barrel re-states — extraction is ADDITIVE and changes NO public name (FR-014).
 *
 * These imports are type-mostly; the load-bearing runtime assertion is the typed error mapper in
 * `src/errors.ts` (`codeForStatus`) which the one-shot path delegates to (P5 — never an opaque error).
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const srcDir = join(here, "..", "src");

function read(name: string): string {
  return readFileSync(join(srcDir, name), "utf8");
}

describe("U4 file layout (plan.md modules exist)", () => {
  it("src/audience.ts defines the bi-modal Audience union + ResourceRef (P7/P11)", () => {
    const text = read("audience.ts");
    expect(text).toContain("export type Audience");
    expect(text).toContain("export interface ResourceRef");
    // The four-audience contract — no fifth representation (NFR-001).
    expect(text).toContain('"html"');
    expect(text).toContain('"markdown"');
    expect(text).toContain('"json"');
    expect(text).toContain('"mcp"');
  });

  it("src/result.ts defines EverResponse + Provenance (P5/P6)", () => {
    const text = read("result.ts");
    expect(text).toContain("export interface EverResponse");
    expect(text).toContain("export interface Provenance");
  });

  it("src/errors.ts defines EverClientError + a typed status→code mapper (P5)", () => {
    const text = read("errors.ts");
    expect(text).toContain("export interface EverClientError");
    expect(text).toContain("export function codeForStatus");
  });
});

describe("U4 errors mapper (transport status → typed code, never opaque) (P5)", async () => {
  // Import the extracted mapper at runtime to prove it is real, not just declared.
  const errors = await import("@ever-zero/client/internal-errors");

  it("maps 401/403 → unauthorized, 404 → not-found, 406 → audience-unsupported", () => {
    expect(errors.codeForStatus(401, undefined)).toBe("unauthorized");
    expect(errors.codeForStatus(403, undefined)).toBe("unauthorized");
    expect(errors.codeForStatus(404, undefined)).toBe("not-found");
    expect(errors.codeForStatus(406, undefined)).toBe("audience-unsupported");
  });

  it("honours an understood wire code on an unmapped status, else generic transport", () => {
    expect(errors.codeForStatus(500, "malformed")).toBe("malformed");
    expect(errors.codeForStatus(500, undefined)).toBe("transport");
    expect(errors.codeForStatus(502, "weird-code")).toBe("transport");
  });
});
