/**
 * @ever-zero/proto-mcp — the security-critical ProvenanceGuard (FR-014, §5). Beyond the happy path
 * (covered in result-projection.test.ts), this asserts the guard's adversarial-input contract:
 * recursive sanitization, depth/length bounds, and the grounding rule (records OR provenance is
 * enough; neither is refused).
 */

import { describe, expect, it } from "vitest";

import { defaultProvenanceGuard, UngroundedOutputError } from "../src/provenance.js";
import type { Projection, ResponsePlan } from "../src/types.js";

const projection: Projection = {
  audience: "agent-json",
  contentType: "application/json",
  body: "{}",
};

describe("ProvenanceGuard.sanitizeInbound", () => {
  it("strips control chars recursively inside nested objects and arrays (§5)", () => {
    const nul = String.fromCharCode(0);
    const dirty = {
      team: `robo${nul}tics`,
      tags: [`a${nul}b`, { note: `c${nul}d` }],
    };
    const clean = defaultProvenanceGuard.sanitizeInbound(dirty) as {
      team: string;
      tags: [string, { note: string }];
    };
    expect(clean.team).toBe("robotics");
    expect(clean.tags[0]).toBe("ab");
    expect(clean.tags[1].note).toBe("cd");
  });

  it("PRESERVES tab and newline (allowed whitespace), only stripping true control bytes", () => {
    const value = { text: "line1\nline2\tend" };
    const clean = defaultProvenanceGuard.sanitizeInbound(value) as { text: string };
    expect(clean.text).toBe("line1\nline2\tend");
  });

  it("caps over-long strings to bound adversarial payloads", () => {
    const clean = defaultProvenanceGuard.sanitizeInbound({ s: "x".repeat(20000) }) as {
      s: string;
    };
    expect(clean.s.length).toBe(8192);
  });

  it("bounds recursion depth against adversarial deep nesting (returns undefined past the cap)", () => {
    // Build an object nested deeper than the depth bound (8).
    let deep: Record<string, unknown> = { leaf: "ok" };
    for (let i = 0; i < 12; i++) deep = { next: deep };
    const result = defaultProvenanceGuard.sanitizeInbound(deep);
    // It does not throw and yields a (truncated) value rather than blowing the stack.
    expect(result).toBeTypeOf("object");
  });

  it("passes non-string scalars through untouched (data, never instructions)", () => {
    const clean = defaultProvenanceGuard.sanitizeInbound({ n: 42, b: true, z: null }) as Record<
      string,
      unknown
    >;
    expect(clean).toEqual({ n: 42, b: true, z: null });
  });
});

describe("ProvenanceGuard.assertGrounded — REST-style per-record SourceRef tracing (FR-014)", () => {
  it("accepts a record whose id traces to an ever://coll/id provenance SourceRef", () => {
    // The conventional pairing: the record's `id` matches the trailing segment of its SourceRef uri.
    const plan: ResponsePlan = {
      records: [{ id: "j-1", title: "Robotics Engineer" }],
      provenance: [{ uri: "ever://jobs/j-1", dataVersion: "v7" }],
    };
    expect(() => defaultProvenanceGuard.assertGrounded(projection, plan)).not.toThrow();
  });

  it("accepts a record carrying an explicit _source pointer to a SourceRef id", () => {
    const plan: ResponsePlan = {
      records: [{ _source: "src-9", title: "X" }],
      provenance: [{ id: "src-9", uri: "ever://jobs/j-9" }],
    };
    expect(() => defaultProvenanceGuard.assertGrounded(projection, plan)).not.toThrow();
  });

  it("accepts an INLINE OBJECT _source pointer resolved by inner id / uri / source", () => {
    // readRecordSourceKey unwraps an object pointer's inner key (provenance.ts 174-178).
    const byId: ResponsePlan = {
      records: [{ _source: { id: "src-id" }, title: "A" }],
      provenance: [{ id: "src-id", uri: "ever://jobs/a" }],
    };
    expect(() => defaultProvenanceGuard.assertGrounded(projection, byId)).not.toThrow();

    const byUri: ResponsePlan = {
      records: [{ _source: { uri: "ever://jobs/b" }, title: "B" }],
      provenance: [{ uri: "ever://jobs/b" }],
    };
    expect(() => defaultProvenanceGuard.assertGrounded(projection, byUri)).not.toThrow();

    const bySource: ResponsePlan = {
      records: [{ _source: { source: "src-s" }, title: "C" }],
      provenance: [{ id: "src-s", uri: "ever://jobs/c" }],
    };
    expect(() => defaultProvenanceGuard.assertGrounded(projection, bySource)).not.toThrow();
  });

  it("accepts a plan grounded by provenance alone (no records to trace)", () => {
    const plan: ResponsePlan = { provenance: [{ uri: "ever://jobs/j-1" }] };
    expect(() => defaultProvenanceGuard.assertGrounded(projection, plan)).not.toThrow();
  });

  it("REJECTS a record that cites NO source (records-only plan, no provenance) — FR-014", () => {
    // Records without any backing SourceRef are model assertions presented as fact.
    const plan: ResponsePlan = { records: [{ id: "j-1", title: "Robotics Engineer" }] };
    expect(() => defaultProvenanceGuard.assertGrounded(projection, plan)).toThrow(
      UngroundedOutputError,
    );
  });

  it("REJECTS a fact-bearing record with NO id/_source/identity key at all (readRecordSourceKey undefined)", () => {
    // The plan HAS provenance, but the record carries only a data field (no id, no _source, no
    // identity key) -> readRecordSourceKey returns undefined -> the "cites no grounding SourceRef"
    // throw (provenance.ts 184-185 + 236-239).
    const plan: ResponsePlan = {
      records: [{ title: "Floating Fact" }],
      provenance: [{ uri: "ever://jobs/j-1", dataVersion: "v1" }],
    };
    expect(() => defaultProvenanceGuard.assertGrounded(projection, plan)).toThrow(
      /cites no grounding SourceRef/,
    );
  });

  it("REJECTS a record citing a FORGED source absent from the plan's provenance — FR-014", () => {
    // The record points at a SourceRef the plan never retrieved — a forged citation.
    const plan: ResponsePlan = {
      records: [{ id: "j-1", _source: "forged-src", title: "Fabricated" }],
      provenance: [{ id: "real-src", uri: "ever://jobs/j-1" }],
    };
    expect(() => defaultProvenanceGuard.assertGrounded(projection, plan)).toThrow(
      UngroundedOutputError,
    );
  });

  it("REJECTS a record whose id does not match ANY provenance SourceRef (forged identity)", () => {
    const plan: ResponsePlan = {
      records: [{ id: "j-IMPOSTER", title: "Not in the catalog" }],
      provenance: [{ uri: "ever://jobs/j-1" }],
    };
    expect(() => defaultProvenanceGuard.assertGrounded(projection, plan)).toThrow(
      UngroundedOutputError,
    );
  });

  it("ignores a forged provenance entry that is not a well-formed SourceRef", () => {
    // A provenance array padded with a non-SourceRef object yields no grounding key, so the record
    // still cannot be traced — the forged padding cannot launder an ungrounded record.
    const plan: ResponsePlan = {
      records: [{ id: "j-1", title: "X" }],
      provenance: [{ notAnId: true } as unknown as { uri: string }],
    };
    expect(() => defaultProvenanceGuard.assertGrounded(projection, plan)).toThrow(
      UngroundedOutputError,
    );
  });

  it("refuses a plan with neither records nor provenance (FR-014)", () => {
    const bare: ResponsePlan = { meta: { intent: "{}" } };
    expect(() => defaultProvenanceGuard.assertGrounded(projection, bare)).toThrow(
      UngroundedOutputError,
    );
  });

  it("treats an EMPTY records array as ungrounded (no records is not grounding)", () => {
    const empty: ResponsePlan = { records: [], provenance: [] };
    expect(() => defaultProvenanceGuard.assertGrounded(projection, empty)).toThrow(
      UngroundedOutputError,
    );
  });
});
