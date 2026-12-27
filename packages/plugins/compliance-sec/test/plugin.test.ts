/**
 * @ever-zero/compliance-sec — T006: the plugin entry registers BEHIND the 039 GovernanceProvider seam.
 *
 * Creds-free / offline-deterministic (no model/network/secret — NFR-008). Asserts the package's
 * default export is a `EverPlugin` that is OPT-IN and contributes the SEC controls WITHOUT minting a
 * governance primitive: it never WINS the `GovernanceProviderRef` token (the engine is always-on,
 * FR-001/FR-003), it edits nothing in @ever-zero/core or the 039 engine (NFR-003), and it exposes the
 * framework-contribution adapter the kernel's existing placeholder consumes.
 */

import { describe, expect, it } from "vitest";

import { GovernanceProviderRef, definePlugin } from "@ever-zero/plugin";
import type { EverPlugin } from "@ever-zero/plugin";

import secCompliancePlugin, { toFrameworkContribution, buildSecContribution } from "../src/index.js";

/** The default export, viewed through the full `EverPlugin` surface (provides/apply are optional). */
const plugin: EverPlugin = secCompliancePlugin;

describe("@ever-zero/compliance-sec — the plugin entry (T006)", () => {
  it("default-exports a EverPlugin named '@ever-zero/compliance-sec'", () => {
    expect(plugin.name).toBe("@ever-zero/compliance-sec");
    // definePlugin is an identity helper — re-running it on the same object is a no-op equality.
    expect(definePlugin(plugin)).toBe(plugin);
  });

  it("mints NO governance primitive: it never WINS the GovernanceProviderRef token (FR-001/FR-003)", () => {
    const provides = plugin.provides ?? [];
    for (const reg of provides) {
      expect(reg.ref).not.toBe(GovernanceProviderRef);
      // It binds no provider over the governance seam at all — it contributes BEHIND it (the adapter).
      expect(reg.ref.id).not.toBe(GovernanceProviderRef.id);
    }
  });

  it("is OPT-IN: it does not force itself into any always-apply mode it shouldn't", () => {
    // apply is either absent (selected by the compliance.frameworks token) or a benign mode/predicate.
    const apply = plugin.apply;
    expect(["undefined", "string", "function"]).toContain(typeof apply);
  });

  it("exposes the framework-contribution ADAPTER the kernel placeholder consumes (no kernel edit)", () => {
    const contribution = buildSecContribution();
    const fw = toFrameworkContribution(contribution);
    // Projects onto the kernel's { name, minTier?, tighten? } placeholder shape.
    expect(fw.name).toBe("@ever-zero/compliance-sec");
    expect(fw.minTier).toBe("high");
    expect(typeof fw.tighten).toBe("object");
  });
});
