/**
 * @ever-zero/proto-mcp — deterministic path-conflict surfacing on ProtocolPoint (FR-017, Edge Case).
 *
 * Protocols accumulate, but two contributions claiming the same `path` MUST be surfaced at
 * registration deterministically — never silently merged / last-write-wins.
 */

import { describe, expect, it } from "vitest";

import { detectConflicts, assertNoConflicts } from "../src/conflict.js";
import type { ContributionClaim } from "../src/conflict.js";

const mcp: ContributionClaim = { name: "@ever-zero/proto-mcp", path: "/mcp", capabilities: ["read"] };
const rest: ContributionClaim = { name: "@ever-zero/proto-rest", path: "/api", capabilities: ["read"] };

describe("detectConflicts", () => {
  it("reports no conflict when paths are distinct (protocols accumulate)", () => {
    expect(detectConflicts([mcp, rest])).toEqual([]);
  });

  it("surfaces a conflict when two plugins claim the same path (FR-017)", () => {
    const other: ContributionClaim = {
      name: "@ever-zero/some-other",
      path: "/mcp",
      capabilities: ["read"],
    };
    const reports = detectConflicts([mcp, other]);
    expect(reports).toHaveLength(1);
    expect(reports[0]?.path).toBe("/mcp");
    // Claimants are SORTED so the report is stable regardless of registration order.
    expect(reports[0]?.claimants).toEqual(["@ever-zero/proto-mcp", "@ever-zero/some-other"]);
    expect(reports[0]?.message).toContain("/mcp");
    expect(reports[0]?.message).toContain("FR-017");
  });

  it("is deterministic: claimant order does not change the report (NFR-005)", () => {
    const other: ContributionClaim = { name: "@ever-zero/aaa", path: "/mcp", capabilities: ["read"] };
    const a = detectConflicts([mcp, other]);
    const b = detectConflicts([other, mcp]);
    expect(a).toEqual(b);
    // Sorted by name -> '@ever-zero/aaa' before '@ever-zero/proto-mcp'.
    expect(a[0]?.claimants).toEqual(["@ever-zero/aaa", "@ever-zero/proto-mcp"]);
  });

  it("reports multiple conflicting paths in stable (path-sorted) order", () => {
    const claims: ContributionClaim[] = [
      { name: "p1", path: "/z", capabilities: ["read"] },
      { name: "p2", path: "/z", capabilities: ["read"] },
      { name: "p3", path: "/a", capabilities: ["read"] },
      { name: "p4", path: "/a", capabilities: ["read"] },
    ];
    const reports = detectConflicts(claims);
    expect(reports.map((r) => r.path)).toEqual(["/a", "/z"]);
  });
});

describe("assertNoConflicts", () => {
  it("does not throw when all paths are unique", () => {
    expect(() => assertNoConflicts([mcp, rest])).not.toThrow();
  });

  it("throws on the first detected conflict (the registration-time gate)", () => {
    const dup: ContributionClaim = { name: "@ever-zero/dup", path: "/mcp", capabilities: ["read"] };
    expect(() => assertNoConflicts([mcp, dup])).toThrow(/\/mcp/);
  });
});
