/**
 * Token-mint + additive-surface test for the 039 governance seam (FR-019; native, generic phrasing).
 * @ever-zero/core · packages/core/test/governance-tokens.test.ts
 *
 * `GovernanceProviderRef` is minted via `defineToken<GovernanceProvider>(...)`, is phantom-typed
 * exactly like the existing refs, follows the established `@ever-zero/core:` id convention
 * (`@ever-zero/core:governance`, matching `@ever-zero/core:agent-runtime` / `@ever-zero/core:project-layout`), and
 * is ADDITIVE: every existing ref still exists, unchanged. UNLIKE the swappable provider refs the
 * governance engine is ALWAYS-ON (the kernel binds a default — U3); the token is NOT a winner-take-all
 * selection. MUST FAIL until `GovernanceProviderRef` is minted + exported (this unit).
 */

import { describe, it, expect } from "vitest";
import {
  GovernanceProviderRef,
  AgentRuntimeRef,
  ProjectLayoutRef,
  AgentProviderRef,
  GroundingProviderRef,
  DecodeBackendRef,
} from "../src/index.js";
import type { GovernanceProvider, ProviderRef } from "../src/index.js";

describe("GovernanceProviderRef token mint (FR-019) + additive surface", () => {
  it("GovernanceProviderRef is a phantom-typed, frozen ProviderRef with a stable id", () => {
    expect(GovernanceProviderRef).toBeDefined();
    expect(typeof GovernanceProviderRef.id).toBe("string");
    expect(GovernanceProviderRef.id.length).toBeGreaterThan(0);
    expect(Object.isFrozen(GovernanceProviderRef)).toBe(true);
  });

  it("follows the @ever-zero/core: id convention (@ever-zero/core:governance)", () => {
    expect(GovernanceProviderRef.id).toBe("@ever-zero/core:governance");
  });

  it("is usable wherever a ProviderRef<GovernanceProvider> is expected (type-level)", () => {
    const ref: ProviderRef<GovernanceProvider> = GovernanceProviderRef;
    expect(ref.id).toBe("@ever-zero/core:governance");
  });

  it("the existing tokens still exist, unchanged (additive — never removed/renamed)", () => {
    expect(AgentProviderRef.id).toBe("@ever-zero/core:agent-provider");
    expect(GroundingProviderRef.id).toBe("@ever-zero/core:grounding-provider");
    expect(DecodeBackendRef.id).toBe("@ever-zero/core:decode-backend");
    expect(AgentRuntimeRef.id).toBe("@ever-zero/core:agent-runtime");
    expect(ProjectLayoutRef.id).toBe("@ever-zero/core:project-layout");
  });

  it("sits ALONGSIDE the existing core sockets under a distinct id (no shadowing)", () => {
    const ids = new Set([
      AgentProviderRef.id,
      GroundingProviderRef.id,
      DecodeBackendRef.id,
      AgentRuntimeRef.id,
      ProjectLayoutRef.id,
      GovernanceProviderRef.id,
    ]);
    expect(ids.size).toBe(6); // six DISTINCT sockets — the governance token shadowed none
  });
});
