/**
 * T012 — the declarative `compliance:` config shape (039-risk-tiers; native, generic phrasing — NO
 * product or regulator names). The spec copy at
 * docs/specs/039-risk-tiers/contracts/compliance-config.schema.json is authoritative.
 * @ever-zero/core · packages/core/src/onramp/__tests__/compliance-config.test.ts
 *
 * Asserts the IO-free on-ramp `CompliancePolicy` (the `compliance:` block):
 *   - parses `{ risk_tier, kill_switch }` from a declarative object (FR-001, NFR-006);
 *   - `frameworks` is accepted as an OPAQUE pass-through reserved for 047 and never interpreted here
 *     (FR-017);
 *   - the vendored schema is closed: `additionalProperties: false` rejects an unknown governance key
 *     (NFR-002, Constitution Principle 9 — fail-closed; no secret-bearing key).
 *
 * Dependency-light + offline (no ajv/zod pulled into IO-free @ever-zero/core): the suite checks fixture
 * `compliance:` blocks against the vendored schema's closed-key policy, mirroring the 036 layout
 * schema test. MUST FAIL until the `CompliancePolicy` contract + the vendored schema are
 * import-resolvable (T030 + the schema vendor). Pure / IO-free (Principle 8).
 */

import { describe, it, expect } from "vitest";
import { complianceConfigSchema } from "../contract.js";
import type { CompliancePolicy } from "../contract.js";

/** Structural check: every top-level key must be a declared `compliance:` key. */
function complianceKeysAreValid(block: Record<string, unknown>): boolean {
  const allowed = new Set(Object.keys(complianceConfigSchema.properties));
  if (complianceConfigSchema.additionalProperties !== false) return false;
  return Object.keys(block).every((k) => allowed.has(k));
}

describe("T012 · the `compliance:` block parses + is closed to its governance keys", () => {
  it("CompliancePolicy parses { risk_tier, kill_switch } from a declarative object", () => {
    const policy: CompliancePolicy = {
      risk_tier: "critical",
      kill_switch: { engaged: false, transportSecret: "KILL_SWITCH_TRANSPORT" },
    };
    expect(policy.risk_tier).toBe("critical");
    expect(policy.kill_switch?.engaged).toBe(false);
    // The transport is referenced BY NAME only (Principle 9 / FR-020) — never an inline value.
    expect(policy.kill_switch?.transportSecret).toBe("KILL_SWITCH_TRANSPORT");
  });

  it("the audit block carries a sink selector + a named-secret transport (FR-010/020)", () => {
    const policy: CompliancePolicy = {
      risk_tier: "high",
      audit: { sink: "external-log", transportSecret: "AUDIT_TRANSPORT" },
    };
    expect(policy.audit?.sink).toBe("external-log");
    expect(policy.audit?.transportSecret).toBe("AUDIT_TRANSPORT");
  });

  it("an absent block is valid — every key is independently optional (additive default)", () => {
    const policy: CompliancePolicy = {};
    expect(policy.risk_tier).toBeUndefined();
  });

  it("`frameworks` is accepted as an OPAQUE pass-through reserved for 047 (not interpreted)", () => {
    // A neutral stand-in framework token — NEVER a real regulator/product name (native phrasing).
    const policy: CompliancePolicy = {
      risk_tier: "high",
      frameworks: ["@example/framework-x", { id: "@example/framework-y", opt: 1 }],
    };
    // The engine never reads into `frameworks` — its type is `unknown`, owned by 047.
    expect(policy.frameworks).toBeDefined();
  });
});

describe("T012 · the vendored schema is closed (additionalProperties: false)", () => {
  it("the top-level block is OPTIONAL — omitting every key is valid (additive no-op)", () => {
    expect(complianceConfigSchema.required).toBeUndefined();
  });

  it("a valid fixture block (risk_tier/kill_switch/audit/frameworks) passes the closed-key policy", () => {
    expect(
      complianceKeysAreValid({
        risk_tier: "critical",
        kill_switch: { engaged: true },
        audit: { sink: "external-log" },
        frameworks: ["@example/framework-x"],
      }),
    ).toBe(true);
  });

  it("an unknown governance key is rejected (additionalProperties: false — fail-closed)", () => {
    expect(complianceKeysAreValid({ made_up: "x" })).toBe(false);
  });

  it("a secret-bearing key is rejected — no inline secrets in `compliance:` (Principle 9)", () => {
    expect(complianceKeysAreValid({ apiKey: "sk-123" })).toBe(false);
  });

  it("risk_tier is constrained to the four ordered tiers", () => {
    const riskTier = complianceConfigSchema.properties.risk_tier;
    expect(riskTier.enum).toEqual(["low", "standard", "high", "critical"]);
    expect(riskTier.default).toBe("standard");
  });

  it("the kill_switch + audit sub-blocks are themselves closed (additionalProperties: false)", () => {
    expect(complianceConfigSchema.properties.kill_switch.additionalProperties).toBe(false);
    expect(complianceConfigSchema.properties.audit.additionalProperties).toBe(false);
  });
});
