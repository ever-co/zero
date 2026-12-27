/**
 * @ever-zero/core · shadow/contract-values.test.ts — the RUNTIME member-list constants of the
 * shadow contract (014-shadow-mode). `model-invariants.test.ts` exercises only the TYPES; the value
 * exports (`ROUTE_KINDS`/`ROUTE_STATES`/`BODY_KINDS`/`SAFE_METHODS`, `CUTOVER_BAR_DEFAULT`,
 * `DEFAULT_REDACTED_KEYS`) are real runtime data the @ever-zero/shadow plugin's zod sketches stay in
 * lockstep with (so core needs NO zod), and were never asserted. This locks their exact values.
 *
 * Imported via the in-tree relative paths (the same style as the rest of the core suite) so the
 * constants are credited to the source module, not a barrel-self-import shadow.
 */

import { describe, it, expect } from "vitest";
import {
  ROUTE_KINDS,
  ROUTE_STATES,
  BODY_KINDS,
  SAFE_METHODS,
} from "../../src/shadow/corpus.js";
import { CUTOVER_BAR_DEFAULT } from "../../src/shadow/parity.js";
import { DEFAULT_REDACTED_KEYS } from "../../src/shadow/privacy.js";
// Also exercise the barrel's value re-exports (index.ts) so the single stable entry is covered.
import {
  ROUTE_KINDS as ROUTE_KINDS_RE,
  CUTOVER_BAR_DEFAULT as CUTOVER_RE,
  DEFAULT_REDACTED_KEYS as REDACTED_RE,
} from "../../src/shadow/index.js";

describe("shadow corpus member lists (FR-001/FR-003/R10)", () => {
  it("ROUTE_KINDS is exactly the three route kinds", () => {
    expect([...ROUTE_KINDS]).toEqual(["read", "mutation", "unknown"]);
  });

  it("ROUTE_STATES is the full ordered lifecycle", () => {
    expect([...ROUTE_STATES]).toEqual([
      "observed",
      "cold",
      "learning",
      "shadowing",
      "eligible",
      "cutover",
      "excluded",
    ]);
  });

  it("BODY_KINDS captures html/json/other", () => {
    expect([...BODY_KINDS]).toEqual(["html", "json", "other"]);
  });

  it("SAFE_METHODS are the idempotent HTTP methods that alone justify a read route (R10)", () => {
    expect([...SAFE_METHODS]).toEqual(["GET", "HEAD", "OPTIONS"]);
    // a mutating method is NOT in the safe set (the gate must treat it as a mutation candidate).
    expect(SAFE_METHODS).not.toContain("POST");
  });
});

describe("shadow cut-over bar default (R2/R3)", () => {
  it("is a conservative high floor with origin-fallback binding OFF by default", () => {
    expect(CUTOVER_BAR_DEFAULT.minContentParity).toBe(0.95);
    expect(CUTOVER_BAR_DEFAULT.requireBoundDataSource).toBe(false);
  });
});

describe("shadow privacy default redaction set (Appendix F / FR-015)", () => {
  it("redacts the canonical credential/PII header + field names", () => {
    for (const key of ["set-cookie", "cookie", "authorization", "password", "token", "ssn", "email"]) {
      expect(DEFAULT_REDACTED_KEYS).toContain(key);
    }
    // the list is non-trivial — a real audit surface, not a stub.
    expect(DEFAULT_REDACTED_KEYS.length).toBeGreaterThanOrEqual(10);
  });
});

describe("shadow barrel value re-exports (single stable entry, T025/T028/T030)", () => {
  it("re-exports the SAME runtime constant instances", () => {
    expect(ROUTE_KINDS_RE).toBe(ROUTE_KINDS);
    expect(CUTOVER_RE).toBe(CUTOVER_BAR_DEFAULT);
    expect(REDACTED_RE).toBe(DEFAULT_REDACTED_KEYS);
  });
});
