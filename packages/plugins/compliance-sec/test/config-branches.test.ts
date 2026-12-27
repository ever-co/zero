/**
 * @ever-zero/compliance-sec · test/config-branches.test.ts — coverage-guided branch fill for the declarative
 * parsers + the tighten-only framework floor + the rule registry (047-compliance-sec; FR-010/013, FR-008,
 * FR-011). Creds-free / offline-deterministic.
 *
 * The headline config.test.ts pins the happy path + a couple of fail-loud cases. This file drives the
 * REMAINING validation branches through the REAL exported `parseSecConfig` (no mock):
 *   - a non-object block / a non-object `audit` / a non-object `audit.retention` / a non-object
 *     `disclosures` each fail loud (FR-013);
 *   - `audit.sink` must be a non-empty string;
 *   - `audit.retention` accepts `years` (integer >= 1, rejects 0/fractional/negative) AND the alternative
 *     `byRecordClass` map (rejects a bad per-class window), and rejects a block declaring NEITHER;
 *   - `audit.transportSecret` must be a string (the non-string arm) and a NAME (the space / non-identifier
 *     inline-secret guards) — distinct from the blank + long-token arms the headline suite hits;
 *   - `disclosures.present` absent => `[]`; a non-array `present` fails loud; an unknown key fails loud;
 *   - the `parseSecConfig` non-object top-level throw.
 * Plus the framework floor (`buildSecContribution`): a configured tier BELOW the SEC floor is rejected
 * (tighten-only, FR-008); and the SEC rule registry's defensive out-of-band lookup throw (FR-011).
 */

import { describe, expect, it } from "vitest";

import { parseSecConfig } from "../src/config.js";
import { buildSecContribution } from "../src/framework.js";
import { secRule, SEC_RULE_REGISTRY } from "../src/rules/sec-rules.js";
import type { SecRuleRef } from "../src/contract.js";

describe("parseSecConfig — top-level shape (FR-013)", () => {
  it("a non-object block fails loud (must be an object)", () => {
    expect(() => parseSecConfig(42)).toThrow(/must be an object/i);
    expect(() => parseSecConfig("nope")).toThrow(/must be an object/i);
    expect(() => parseSecConfig(true)).toThrow(/must be an object/i);
  });

  it("null/undefined yield the empty package defaults (the absent-block arm)", () => {
    expect(parseSecConfig(null)).toEqual({});
    expect(parseSecConfig(undefined)).toEqual({});
  });

  it("an empty object yields the empty config (no keys present)", () => {
    expect(parseSecConfig({})).toEqual({});
  });
});

describe("parseSecConfig — audit block validation", () => {
  it("a non-object `audit` fails loud", () => {
    expect(() => parseSecConfig({ audit: "x" })).toThrow(/audit.*must be an object/i);
    expect(() => parseSecConfig({ audit: null })).toThrow(/audit.*must be an object/i);
  });

  it("`audit.sink` must be a non-empty string", () => {
    expect(() => parseSecConfig({ audit: { sink: "" } })).toThrow(/sink.*non-empty/i);
    expect(() => parseSecConfig({ audit: { sink: 123 } })).toThrow(/sink.*non-empty/i);
  });

  it("a valid `audit.sink` is accepted on its own (no retention/secret)", () => {
    const cfg = parseSecConfig({ audit: { sink: "@acme/worm" } });
    expect(cfg.audit?.sink).toBe("@acme/worm");
    expect(cfg.audit?.retention).toBeUndefined();
    expect(cfg.audit?.transportSecret).toBeUndefined();
  });
});

describe("parseSecConfig — audit.retention (years | byRecordClass)", () => {
  it("a non-object retention fails loud", () => {
    expect(() => parseSecConfig({ audit: { retention: "6y" } })).toThrow(/retention.*must be an object/i);
    expect(() => parseSecConfig({ audit: { retention: null } })).toThrow(/retention.*must be an object/i);
  });

  it("accepts a positive integer `years`", () => {
    const cfg = parseSecConfig({ audit: { retention: { years: 6 } } });
    expect(cfg.audit?.retention).toEqual({ years: 6 });
  });

  it("rejects a non-integer / zero / negative `years`", () => {
    expect(() => parseSecConfig({ audit: { retention: { years: 0 } } })).toThrow(/years.*integer >= 1/i);
    expect(() => parseSecConfig({ audit: { retention: { years: -3 } } })).toThrow(/years.*integer >= 1/i);
    expect(() => parseSecConfig({ audit: { retention: { years: 2.5 } } })).toThrow(/years.*integer >= 1/i);
  });

  it("accepts a `byRecordClass` map of per-class windows", () => {
    const cfg = parseSecConfig({
      audit: { retention: { byRecordClass: { communications: { years: 3 }, trades: { years: 6 } } } },
    });
    expect(cfg.audit?.retention).toEqual({
      byRecordClass: { communications: { years: 3 }, trades: { years: 6 } },
    });
  });

  it("rejects a `byRecordClass` window with a bad years value", () => {
    expect(() =>
      parseSecConfig({ audit: { retention: { byRecordClass: { comms: { years: 0 } } } } }),
    ).toThrow(/class 'comms'.*integer >= 1/i);
    expect(() =>
      parseSecConfig({ audit: { retention: { byRecordClass: { comms: { years: "lots" } } } } }),
    ).toThrow(/class 'comms'.*integer >= 1/i);
  });

  it("rejects a retention block declaring NEITHER years NOR byRecordClass", () => {
    expect(() => parseSecConfig({ audit: { retention: {} } })).toThrow(/must declare `years` or `byRecordClass`/i);
    expect(() => parseSecConfig({ audit: { retention: { foo: 1 } } })).toThrow(/years.*byRecordClass/i);
  });
});

describe("parseSecConfig — transportSecret by-NAME guards (FR-010/P9)", () => {
  it("a non-string transportSecret fails loud (must be a string NAME)", () => {
    expect(() => parseSecConfig({ audit: { transportSecret: 12345 } })).toThrow(/must be a string secret NAME/i);
    expect(() => parseSecConfig({ audit: { transportSecret: {} } })).toThrow(/must be a string secret NAME/i);
  });

  it("a value with a SPACE is rejected (a NAME has no spaces — the inline-value guard)", () => {
    expect(() => parseSecConfig({ audit: { transportSecret: "MY TOKEN" } })).toThrow(/NAME, never an inlined value/i);
  });

  it("a value with non-identifier characters is rejected (looks like an inlined value)", () => {
    expect(() => parseSecConfig({ audit: { transportSecret: "tok@n!" } })).toThrow(/NAME, never an inlined value/i);
  });

  it("a conventional UPPER_SNAKE NAME passes", () => {
    const cfg = parseSecConfig({ audit: { transportSecret: "SEC_WORM_TOKEN" } });
    expect(cfg.audit?.transportSecret).toBe("SEC_WORM_TOKEN");
  });

  it("rejects a NAME with surrounding whitespace (as-built: the inline-value guard tests the RAW value)", () => {
    // AS-BUILT: parseSecretName's blank-check trims, but the inline-secret heuristic tests the UNTRIMMED
    // `value` against /[^A-Za-z0-9_-]/ — so surrounding whitespace makes the raw value "look inlined" and
    // it is rejected. Pinned (not changed): the caller must pass a clean NAME, never a padded one. The
    // upstream ever.yml loader already yields un-padded scalars, so this is benign in practice.
    expect(() => parseSecConfig({ audit: { transportSecret: "  SEC_WORM_TOKEN  " } })).toThrow(
      /NAME, never an inlined value/i,
    );
  });
});

describe("parseSecConfig — disclosures.present validation", () => {
  it("an absent `present` yields an empty present set", () => {
    const cfg = parseSecConfig({ disclosures: {} });
    expect(cfg.disclosures).toEqual({ present: [] });
  });

  it("a non-object `disclosures` fails loud", () => {
    expect(() => parseSecConfig({ disclosures: "relationship" })).toThrow(/disclosures.*must be an object/i);
    expect(() => parseSecConfig({ disclosures: null })).toThrow(/disclosures.*must be an object/i);
  });

  it("a non-array `present` fails loud", () => {
    expect(() => parseSecConfig({ disclosures: { present: "relationship" } })).toThrow(/present.*must be an array/i);
  });

  it("an unknown disclosure key fails loud (names the expected set)", () => {
    expect(() => parseSecConfig({ disclosures: { present: ["relationship", "made-up"] } })).toThrow(
      /unknown disclosure key 'made-up'/i,
    );
    expect(() => parseSecConfig({ disclosures: { present: [42] } })).toThrow(/unknown disclosure key/i);
  });

  it("all four known disclosure keys pass", () => {
    const cfg = parseSecConfig({
      disclosures: { present: ["relationship", "conflicts", "privacy-notice", "safeguards"] },
    });
    expect(cfg.disclosures?.present).toEqual(["relationship", "conflicts", "privacy-notice", "safeguards"]);
  });
});

describe("buildSecContribution — the supervisory floor is RAISE-only (FR-008)", () => {
  it("a configured minTier BELOW the SEC floor ('high') is rejected", () => {
    // 'low' and 'standard' are below the SEC supervisory floor — a loosening, rejected (tighten-only).
    expect(() => buildSecContribution({ minTier: "low" })).toThrow(/below the SEC supervisory floor/i);
    expect(() => buildSecContribution({ minTier: "standard" })).toThrow(/may only RAISE the floor/i);
  });

  it("a configured minTier AT or ABOVE the floor is accepted and raises the minimum", () => {
    expect(buildSecContribution({ minTier: "high" }).minimumTier).toBe("high");
    expect(buildSecContribution({ minTier: "critical" }).minimumTier).toBe("critical");
  });

  it("an absent minTier uses the package floor ('high')", () => {
    expect(buildSecContribution().minimumTier).toBe("high");
    expect(buildSecContribution({}).minimumTier).toBe("high");
  });
});

describe("secRule — registry lookup + the defensive out-of-band guard (FR-011)", () => {
  it("resolves each of the three shipped rules", () => {
    for (const rule of SEC_RULE_REGISTRY) {
      expect(secRule(rule.ref)).toBe(rule);
    }
    expect(secRule("reg-bi").citation).toBe("17 CFR 240.15l-1");
  });

  it("throws on an out-of-band (non-shipped) rule ref — the defensive guard", () => {
    expect(() => secRule("rule-99z9" as unknown as SecRuleRef)).toThrow(/unknown SEC rule 'rule-99z9'/i);
  });
});
