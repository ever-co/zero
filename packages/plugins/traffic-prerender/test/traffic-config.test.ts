/**
 * TrafficConfig (012 §45, FR-012/016, research D2/D4/D6) — the `ever.yml` `traffic:` block validator.
 *
 * REAL tests (drive the vendored Zod schema):
 *   - accepts the quickstart `traffic:` block (source/cadence/policy/onMissingSummary);
 *   - rejects a non-enum cadence;
 *   - applies defaults for an empty/absent block (request-log, weekly, head policy, empty-head);
 *   - the HeadPolicy default-fills coverageTarget 0.90 + maxRoutes 200.
 */

import { describe, it, expect } from "vitest";
import {
  parseTrafficConfig,
  safeParseTrafficConfig,
  TrafficConfigSchema,
} from "../src/index.js";

describe("parseTrafficConfig — accepts a valid block", () => {
  it("accepts the quickstart traffic: block", () => {
    const cfg = parseTrafficConfig({
      source: "cloudflare-zone",
      cadence: "daily",
      policy: { coverageTarget: 0.95, maxRoutes: 150, bakeBudgetMs: 30000, seed: ["/"] },
      onMissingSummary: "empty-head",
    });
    expect(cfg.source).toBe("cloudflare-zone");
    expect(cfg.cadence).toBe("daily");
    expect(cfg.policy.coverageTarget).toBe(0.95);
    expect(cfg.policy.maxRoutes).toBe(150);
    expect(cfg.policy.bakeBudgetMs).toBe(30000);
    expect(cfg.policy.seed).toEqual(["/"]);
  });

  it("accepts an open-set source token (a registered DemandSource plugin)", () => {
    expect(parseTrafficConfig({ source: "my-access-log-plugin" }).source).toBe("my-access-log-plugin");
  });
});

describe("parseTrafficConfig — defaults (research D4/D6)", () => {
  it("an empty block yields the shipped defaults", () => {
    const cfg = parseTrafficConfig({});
    expect(cfg.source).toBe("request-log"); // FR-012 default source
    expect(cfg.cadence).toBe("weekly"); // research D6
    expect(cfg.onMissingSummary).toBe("empty-head"); // research D4
    expect(cfg.policy.coverageTarget).toBe(0.9); // research D2
    expect(cfg.policy.maxRoutes).toBe(200);
    expect(cfg.policy.bakeBudgetMs).toBeUndefined();
  });

  it("an ABSENT block (undefined) defaults the same as an empty one", () => {
    expect(parseTrafficConfig(undefined)).toEqual(parseTrafficConfig({}));
  });
});

describe("parseTrafficConfig — rejects an invalid block", () => {
  it("rejects a non-enum cadence", () => {
    expect(() => parseTrafficConfig({ cadence: "hourly" })).toThrow();
    const safe = safeParseTrafficConfig({ cadence: "hourly" });
    expect(safe.success).toBe(false);
  });

  it("rejects a coverageTarget outside [0,1]", () => {
    expect(() => parseTrafficConfig({ policy: { coverageTarget: 2 } })).toThrow();
  });

  it("rejects a non-positive maxRoutes", () => {
    expect(() => parseTrafficConfig({ policy: { maxRoutes: 0 } })).toThrow();
    expect(() => parseTrafficConfig({ policy: { maxRoutes: -5 } })).toThrow();
  });

  it("rejects an invalid onMissingSummary", () => {
    expect(() => TrafficConfigSchema.parse({ onMissingSummary: "explode" })).toThrow();
  });
});
