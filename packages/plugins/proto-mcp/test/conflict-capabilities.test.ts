/**
 * @ever-zero/proto-mcp — the additive capability diagnostic on a ConflictReport (FR-017).
 *
 * `detectConflicts` now records the distinct capabilities the colliding claimants declared, in
 * canonical order (`read` before `act`), de-duplicated. The existing `path`/`claimants`/`message`
 * fields are unchanged (covered by conflict.test.ts); these tests pin the new field only.
 */

import { describe, expect, it } from "vitest";

import { detectConflicts } from "../src/conflict.js";
import type { ContributionClaim } from "../src/conflict.js";

describe("detectConflicts — capability diagnostic", () => {
  it("records the distinct capabilities of the colliding claimants in canonical order", () => {
    const claims: ContributionClaim[] = [
      { name: "@ever-zero/proto-mcp", path: "/mcp", capabilities: ["read"] },
      { name: "@ever-zero/other", path: "/mcp", capabilities: ["act", "read"] },
    ];
    const reports = detectConflicts(claims);
    expect(reports).toHaveLength(1);
    // read before act, de-duplicated across both claimants.
    expect(reports[0]?.capabilities).toEqual(["read", "act"]);
  });

  it("is deterministic regardless of claimant order (NFR-005)", () => {
    const a: ContributionClaim = { name: "a", path: "/x", capabilities: ["act"] };
    const b: ContributionClaim = { name: "b", path: "/x", capabilities: ["read"] };
    expect(detectConflicts([a, b])).toEqual(detectConflicts([b, a]));
    expect(detectConflicts([a, b])[0]?.capabilities).toEqual(["read", "act"]);
  });

  it("reports only the read capability when both claimants are read-only", () => {
    const claims: ContributionClaim[] = [
      { name: "p1", path: "/api", capabilities: ["read"] },
      { name: "p2", path: "/api", capabilities: ["read"] },
    ];
    expect(detectConflicts(claims)[0]?.capabilities).toEqual(["read"]);
  });
});
