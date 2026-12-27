/**
 * @ever-zero/plugin-opengap — U1 vendored-contract divergence guard (045, T004/T005).
 *
 * Offline-deterministic. Asserts the two DELIBERATE divergences the vendored contract documents are
 * actually encoded, and that the package never imports the spec copy (docs/specs is AUTHORITATIVE but
 * never imported). Type-only shapes are exercised through value-level witnesses + a source-text scan.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { openGapPluginCapability } from "./index.js";
import type {
  RiskTier,
  GovernancePosture,
  OpenGapConvention,
  OpenGapConventionId,
} from "./index.js";

const here = dirname(fileURLToPath(import.meta.url));

describe("U1 — Divergence 1: RiskTier/GovernancePosture are RECONCILED to @ever-zero/core (039 landed)", () => {
  it("RiskTier is the four-tier ladder; GovernancePosture is the REAL 039 posture shape", () => {
    // value witnesses prove the reconciled types are usable in this package against the real shapes
    const tiers: RiskTier[] = ["low", "standard", "high", "critical"];
    expect(tiers).toHaveLength(4);
    const posture: GovernancePosture = {
      tier: "high",
      permissionModeDefault: "prompt",
      gateDisposition: "ask",
      auditMandated: true,
      toolScopeEnforced: true,
      killSwitchEnabled: false,
    };
    expect(posture.tier).toBe("high");
  });

  it("contract.ts now IMPORTS RiskTier/GovernancePosture from @ever-zero/core (039 has landed)", () => {
    const src = readFileSync(join(here, "contract.ts"), "utf8");
    // the reconciliation note must be present, and the local placeholders removed (no `export type RiskTier =`)
    expect(src).toContain("RECONCILED");
    expect(src).not.toMatch(/export type RiskTier =/);
    expect(src).not.toContain("LOCAL PLACEHOLDER");
    // the @ever-zero/core import block exists AND pulls RiskTier + GovernancePosture from core
    const coreImport = src.match(/from "@ever-zero\/core";/);
    expect(coreImport).not.toBeNull();
    expect(src).toMatch(/RiskTier,\s*\n\s*GovernancePosture,[^]*?from "@ever-zero\/core"/);
  });
});

describe("U1 — Divergence 2: OpenGapConvention is an IN-PLUGIN shape, not a core Convention", () => {
  it("the convention id is the string 'opengap' and the shape is plugin-gated", () => {
    const id: OpenGapConventionId = "opengap";
    // a value witness of the in-plugin convention shape (constructed locally, not from core)
    const conv: OpenGapConvention = {
      id,
      fingerprint: { requires: ["agent.yaml", "SOUL.md"] },
      pluginGated: true,
      concepts: [],
    };
    expect(conv.id).toBe("opengap");
    expect(conv.fingerprint.requires).toEqual(["agent.yaml", "SOUL.md"]);
    expect(conv.pluginGated).toBe(true);
  });

  it("contract.ts documents the closed-Convention divergence and authoritative spec note", () => {
    const src = readFileSync(join(here, "contract.ts"), "utf8");
    expect(src).toContain("AUTHORITATIVE");
    expect(src).toContain("IN-PLUGIN value object");
    expect(src).toContain("CLOSED");
  });

  it("the capability constant is byte-stable (least privilege)", () => {
    expect(openGapPluginCapability).toEqual({
      filesystem: { read: ["<root>/**"], write: [] },
      network: [],
      secrets: [],
    });
  });
});
