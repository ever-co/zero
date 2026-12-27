/**
 * @ever-zero/plugin-opengap — T024 end-to-end walkthrough over the contract surface (045).
 *
 * Offline-deterministic. For each complete fixture: detect (agent.yaml + SOUL.md) -> contribute the
 * OpenGap convention -> recognize per concept (as-is, nothing moved) -> bridge agent.yaml into
 * selection -> map the compliance tier -> (with a code-shaped guest) materialize deterministically
 * into an Untrusted artifact -> emit the honest support record. No file moved; no code generated on
 * the native path. Covers FR-002/FR-004/FR-009/FR-012/FR-013/FR-014.
 */

import { isUntrusted, unwrap, TIER_POSTURE } from "@ever-zero/core";
import type { FactBundle, FactEntry } from "@ever-zero/core";

import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  isOpenGapRepo,
  convention,
  recognize,
  readManifest,
  bridgeSelection,
  mapComplianceTier,
  toRiskTier,
  deterministicTarget,
  supportRecord,
} from "../src/index.js";
import type { GovernancePosture, RiskTier, SelectPosture } from "../src/index.js";

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const fx = (name: string) => join(fixturesDir, name);

const fakeSelectPosture: SelectPosture = (tier: RiskTier): GovernancePosture => TIER_POSTURE[tier];

describe("T024 — full recognition walkthrough (no file moved; no native-path codegen)", () => {
  it("detect -> convention -> recognize -> bridge -> map -> materialize -> report (full)", async () => {
    const root = fx("full");

    // 1) detect
    expect(await isOpenGapRepo(root)).toBe(true);

    // 2) contribute the in-plugin convention
    const conv = convention();
    expect(conv.id).toBe("opengap");
    expect(conv.concepts.length).toBeGreaterThan(0);

    // 3) recognize per concept, as-is
    const report = await recognize(root);
    expect(report.convention).toBe("opengap");
    expect(report.recognized.length).toBeGreaterThan(0);

    // 4) bridge agent.yaml into selection
    const manifest = await readManifest(root);
    const fragment = bridgeSelection(manifest!);
    expect(fragment.model?.preferred).toBe("anthropic/claude-sonnet-4-6");

    // 5) map the compliance tier (full declares `standard`)
    const posture = mapComplianceTier(manifest!.compliance ?? {}, fakeSelectPosture);
    expect(posture.tier).toBe(toRiskTier(manifest!.compliance?.risk_tier));

    // 6) materialize deterministically into an Untrusted artifact (guest path)
    const bundle: FactBundle = (() => {
      const entry: FactEntry = {
        ref: { source: "tool", key: "tools/search" },
        bytes: new TextEncoder().encode("name: search\ndescription: Search.\n"),
        hash: "abc",
        origin: "tools/search.yaml",
      };
      return { entries: new Map([["tool:tools/search", entry]]) };
    })();
    const out = await deterministicTarget().materialize(bundle, "runtime:guest");
    expect(isUntrusted(out)).toBe(true);
    expect(unwrap(out).every((a) => a.provenance.path === "det")).toBe(true);

    // 7) honest support record
    const rec = supportRecord();
    expect(rec.honored.length).toBeGreaterThan(0);
  });

  it("a non-OpenGap root recognizes nothing and produces no manifest (native default)", async () => {
    expect(await isOpenGapRepo(fixturesDir)).toBe(false);
    const report = await recognize(fixturesDir);
    expect(report.manifest).toBeUndefined();
    expect(report.recognized).toEqual([]);
  });

  it("the dual fixture recognizes the OpenGap side as-is (coexists with .ever/)", async () => {
    const report = await recognize(fx("dual-with-dotever"));
    expect(report.convention).toBe("opengap");
    expect(report.recognized.some((c) => c.concept === "memory")).toBe(true);
  });
});
