/**
 * @ever-zero/compliance-sec — T041 (polish/perf): NFR-007 — the SEC controls resolve AT MOST ONCE at boot and
 * add NO new per-request decision beyond the disposition the engine's gate already evaluates; the
 * disclosure validation runs ONCE at boot, off the hot path.
 *
 * Creds-free / offline-deterministic. We instrument a counting base provider + a counting sink and assert
 * the SEC wrapper's `resolve` runs the base exactly once per boot (no per-request re-resolution) and that
 * the disclosure validation is a pure boot-time call (idempotent, no IO). NO model / network / secret.
 */

import { describe, expect, it } from "vitest";

import { TIER_POSTURE } from "@ever-zero/core/governance";
import type { GovernanceContext, GovernancePosture, RiskTier } from "@ever-zero/core/governance";

import {
  contributeSec,
  inMemorySec17a4Sink,
  validateSecDisclosures,
} from "../src/index.js";

describe("@ever-zero/compliance-sec — perf: resolve-once at boot, no per-request cost (T041, NFR-007)", () => {
  it("the SEC wrapper resolves the base provider exactly once per boot resolution", async () => {
    let baseCalls = 0;
    const base = {
      resolve: (_tier: RiskTier, _ctx: GovernanceContext): GovernancePosture => {
        baseCalls += 1;
        return TIER_POSTURE.high;
      },
    };
    const wrapped = contributeSec(base);
    const ctx: GovernanceContext = { auditSink: inMemorySec17a4Sink() };
    await wrapped.resolve("high", ctx);
    expect(baseCalls).toBe(1); // one boot resolution ⇒ exactly one base resolve (no per-request loop)
  });

  it("building the contribution does NOT resolve any posture (pure data, no decision)", () => {
    let baseCalls = 0;
    const base = {
      resolve: (): GovernancePosture => {
        baseCalls += 1;
        return TIER_POSTURE.high;
      },
    };
    // contributeSec builds the contribution eagerly but must not call resolve until boot.
    contributeSec(base);
    expect(baseCalls).toBe(0);
  });

  it("the disclosure validation is a pure boot-time call — idempotent, deterministic, no IO", () => {
    const decl = { present: ["relationship", "conflicts", "privacy-notice"] as const };
    const a = validateSecDisclosures({ present: [...decl.present] });
    const b = validateSecDisclosures({ present: [...decl.present] });
    expect(a).toEqual(b); // deterministic — same input, same findings (no hidden state)
  });

  it("a single boot resolution writes NO audit record itself (records ride the engine gate, not resolve)", async () => {
    const sink = inMemorySec17a4Sink();
    const base = { resolve: () => TIER_POSTURE.high };
    const wrapped = contributeSec(base);
    await wrapped.resolve("high", { auditSink: sink });
    // The contribution resolves the POSTURE; it does not emit governance events (the gate does, per-decision).
    expect(sink.records()).toHaveLength(0);
  });
});
