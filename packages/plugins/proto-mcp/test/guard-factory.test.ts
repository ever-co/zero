/**
 * @ever-zero/proto-mcp — the configurable ProvenanceGuard factory (additive extension seam).
 *
 * `createProvenanceGuard(limits)` builds a guard with tunable adversarial-input bounds; with no
 * args it is behaviour-identical to `defaultProvenanceGuard`. The grounding rule stays fixed
 * (security-critical, not tunable). These complement provenance.test.ts (which pins the defaults).
 */

import { describe, expect, it } from "vitest";

import {
  createProvenanceGuard,
  DEFAULT_GUARD_LIMITS,
  defaultProvenanceGuard,
  UngroundedOutputError,
} from "../src/provenance.js";
import type { Projection, ResponsePlan } from "../src/types.js";

const projection: Projection = {
  audience: "agent-json",
  contentType: "application/json",
  body: "{}",
};

describe("createProvenanceGuard — defaults", () => {
  it("with no args matches the default string-length cap (parity with defaultProvenanceGuard)", () => {
    const guard = createProvenanceGuard();
    const a = guard.sanitizeInbound({ s: "x".repeat(20000) }) as { s: string };
    const b = defaultProvenanceGuard.sanitizeInbound({ s: "x".repeat(20000) }) as { s: string };
    expect(a.s.length).toBe(b.s.length);
    expect(a.s.length).toBe(DEFAULT_GUARD_LIMITS.maxStringLength);
  });

  it("exposes the documented default limits", () => {
    expect(DEFAULT_GUARD_LIMITS).toEqual({
      maxDepth: 8,
      maxStringLength: 8192,
      maxArrayLength: 256,
    });
  });
});

describe("createProvenanceGuard — custom bounds", () => {
  it("honours a tighter string cap", () => {
    const guard = createProvenanceGuard({ maxStringLength: 4 });
    const clean = guard.sanitizeInbound({ s: "abcdefgh" }) as { s: string };
    expect(clean.s).toBe("abcd");
  });

  it("honours a tighter array cap", () => {
    const guard = createProvenanceGuard({ maxArrayLength: 2 });
    const clean = guard.sanitizeInbound({ a: [1, 2, 3, 4, 5] }) as { a: number[] };
    expect(clean.a).toEqual([1, 2]);
  });

  it("honours a shallower depth bound (drops sub-trees past the cap)", () => {
    const guard = createProvenanceGuard({ maxDepth: 1 });
    const clean = guard.sanitizeInbound({ a: { b: { c: "deep" } } }) as {
      a: { b: unknown };
    };
    // depth 0 = {a}, depth 1 = {b}, depth 2 = {c} which is > maxDepth(1) -> dropped to undefined.
    expect(clean.a.b).toBeUndefined();
  });

  it("still strips control chars regardless of bounds (content gate is not tunable away)", () => {
    const guard = createProvenanceGuard({ maxStringLength: 100 });
    const clean = guard.sanitizeInbound({ s: `a${String.fromCharCode(0)}b` }) as { s: string };
    expect(clean.s).toBe("ab");
  });

  it("keeps the fixed grounding rule: a bare plan is still refused (FR-014)", () => {
    const guard = createProvenanceGuard({ maxDepth: 100 });
    const bare: ResponsePlan = { meta: { intent: "{}" } };
    expect(() => guard.assertGrounded(projection, bare)).toThrow(UngroundedOutputError);
  });

  it("keeps the fixed grounding rule: a record traced to a real SourceRef is accepted", () => {
    const guard = createProvenanceGuard();
    const plan: ResponsePlan = {
      records: [{ id: "j-1" }],
      provenance: [{ uri: "ever://jobs/j-1" }],
    };
    expect(() => guard.assertGrounded(projection, plan)).not.toThrow();
  });

  it("keeps the fixed grounding rule: a record with no backing SourceRef is refused (FR-014)", () => {
    const guard = createProvenanceGuard({ maxDepth: 100 });
    const ungrounded: ResponsePlan = { records: [{ id: "j-1" }] };
    expect(() => guard.assertGrounded(projection, ungrounded)).toThrow(UngroundedOutputError);
  });
});
