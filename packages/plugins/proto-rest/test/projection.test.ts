/**
 * Projection, the bi-modal invariant, and the provenance/injection guard (FR-010, FR-014).
 *
 * These exercise the REAL exported behavior of src/projection.ts: intent normalization is the
 * shared anchor that lets a human GET and an agent tools/call converge (acceptance scenario 3),
 * and the default guard refuses to serve an ungrounded or empty projection (constitution §5).
 */

import { describe, expect, it } from "vitest";
import {
  defaultProvenanceGuard,
  normalizeIntent,
  trustInbound,
  UngroundedOutputError,
  type Projection,
} from "../src/projection.js";

describe("normalizeIntent (FR-010 — shared intent, the bi-modal anchor)", () => {
  it("stringifies validated arg values into the filter map", () => {
    // validateQuery yields booleans for the `remote` field; the intent normalizes to strings so
    // the cache key is encoding-agnostic.
    const intent = normalizeIntent("jobs", { remote: true, team: "robotics" });
    expect(intent).toEqual({
      collection: "jobs",
      filters: { remote: "true", team: "robotics" },
    });
  });

  it("sorts filter keys so the intent is byte-stable regardless of arg order (NFR-004/005)", () => {
    const a = normalizeIntent("jobs", { team: "robotics", remote: "true", level: "senior" });
    const b = normalizeIntent("jobs", { level: "senior", remote: "true", team: "robotics" });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    // keys come out sorted, not in insertion order
    expect(Object.keys(a.filters)).toEqual(["level", "remote", "team"]);
  });

  it("acceptance scenario 3: a human GET and an agent tools/call yield the SAME intent", () => {
    // GET /api/jobs?team=robotics   (query-string encoding)
    const restIntent = normalizeIntent("jobs", { team: "robotics" });
    // tools/call list_jobs { team: "robotics" }   (JSON-RPC params encoding)
    const mcpIntent = normalizeIntent("jobs", { team: "robotics" });
    expect(restIntent).toEqual(mcpIntent);
    // The two requests share every cache-key field except audience: the intent itself is identical,
    // so a plan paid for once warms both surfaces (NFR-004).
    expect(restIntent.collection).toBe(mcpIntent.collection);
    expect(restIntent.filters).toEqual(mcpIntent.filters);
  });

  it("produces an empty filter map for a no-filter list request", () => {
    expect(normalizeIntent("jobs", {})).toEqual({ collection: "jobs", filters: {} });
  });
});

describe("defaultProvenanceGuard (FR-014 — every served field traces to a real SourceRef)", () => {
  const projection = (body: string): Projection => ({
    audience: "agent-json",
    contentType: "application/json",
    body,
  });

  // A grounded plan carries `provenance: SourceRef[]` — the pointers the Agent retrieved before
  // planning (design §E.1 `Plan.provenance: SourceRef[]`). Each SourceRef is `{ id, uri?, ... }`.
  const groundedPlan = (...refs: { id: string; uri?: string }[]) => ({ provenance: refs });

  it("accepts a served body whose every record traces to a plan SourceRef", () => {
    // Two grounded jobs, each citing a source the plan actually retrieved.
    const plan = groundedPlan(
      { id: "jobs/senior-rust", uri: "datarepo:jobs/senior-rust.md" },
      { id: "jobs/staff-go", uri: "datarepo:jobs/staff-go.md" },
    );
    const body = JSON.stringify([
      { title: "Senior Rust Engineer", team: "robotics", _source: "jobs/senior-rust" },
      { title: "Staff Go Engineer", team: "platform", _source: "jobs/staff-go" },
    ]);
    expect(() => defaultProvenanceGuard.assertGrounded(projection(body), plan)).not.toThrow();
  });

  it("accepts a record that cites its source by uri rather than id", () => {
    const plan = groundedPlan({ id: "jobs/senior-rust", uri: "datarepo:jobs/senior-rust.md" });
    const body = JSON.stringify([
      { title: "Senior Rust Engineer", _source: "datarepo:jobs/senior-rust.md" },
    ]);
    expect(() => defaultProvenanceGuard.assertGrounded(projection(body), plan)).not.toThrow();
  });

  it("accepts an empty result set (no records assert a fact, so none needs a source)", () => {
    // An empty list is a grounded answer: 'no jobs match' is itself backed by the query source.
    const plan = groundedPlan({ id: "query:jobs?team=robotics" });
    expect(() => defaultProvenanceGuard.assertGrounded(projection("[]"), plan)).not.toThrow();
  });

  it("rejects a served record that cites NO grounding SourceRef (ungrounded assertion)", () => {
    const plan = groundedPlan({ id: "jobs/senior-rust" });
    // The second record asserts facts but carries no provenance pointer — a model assertion.
    const body = JSON.stringify([
      { title: "Senior Rust Engineer", _source: "jobs/senior-rust" },
      { title: "Fabricated Job", team: "ghost" },
    ]);
    expect(() => defaultProvenanceGuard.assertGrounded(projection(body), plan)).toThrow(
      UngroundedOutputError,
    );
  });

  it("rejects a record citing a source the plan never retrieved (ungrounded provenance)", () => {
    const plan = groundedPlan({ id: "jobs/senior-rust" });
    const body = JSON.stringify([
      { title: "Invented Job", _source: "jobs/does-not-exist" },
    ]);
    expect(() => defaultProvenanceGuard.assertGrounded(projection(body), plan)).toThrow(
      UngroundedOutputError,
    );
  });

  it("rejects a fact-bearing body when the plan carries no provenance at all", () => {
    // A plan with no `provenance` array has retrieved nothing — every served field is ungrounded.
    const body = JSON.stringify([{ title: "Senior Rust Engineer", _source: "jobs/senior-rust" }]);
    expect(() =>
      defaultProvenanceGuard.assertGrounded(projection(body), { catalogId: "jobs" }),
    ).toThrow(UngroundedOutputError);
  });

  it("ignores a fabricated provenance entry that is not a well-formed SourceRef", () => {
    // The plan's only 'source' has no string `id`, so it is not a real SourceRef and cannot ground
    // anything — the served record that cites it must be rejected (P5: no fabricated pointers).
    const plan = { provenance: [{ note: "not a source ref" }] };
    const body = JSON.stringify([{ title: "Senior Rust Engineer", _source: "jobs/senior-rust" }]);
    expect(() => defaultProvenanceGuard.assertGrounded(projection(body), plan)).toThrow(
      UngroundedOutputError,
    );
  });

  it("rejects a projection with no plan (ungrounded model assertion)", () => {
    expect(() => defaultProvenanceGuard.assertGrounded(projection("[]"), null)).toThrow(
      UngroundedOutputError,
    );
    expect(() => defaultProvenanceGuard.assertGrounded(projection("[]"), undefined)).toThrow(
      UngroundedOutputError,
    );
  });

  it("rejects an empty-body projection even when a plan is present", () => {
    expect(() =>
      defaultProvenanceGuard.assertGrounded(projection(""), groundedPlan({ id: "x" })),
    ).toThrow(UngroundedOutputError);
  });

  it("rejects a JSON body that cannot be parsed (cannot verify grounding)", () => {
    const plan = groundedPlan({ id: "jobs/senior-rust" });
    expect(() =>
      defaultProvenanceGuard.assertGrounded(projection("{not json"), plan),
    ).toThrow(UngroundedOutputError);
  });

  it("resolves an INLINE OBJECT provenance pointer ({ source: ... })", () => {
    // The served record embeds the ref inline as an object whose inner `source` key the resolver
    // unwraps (readProvenancePointer object arm, projection.ts 174-179 — id/uri are checked then
    // fall through to source). `source` is itself a provenance-pointer key, so the nested object is
    // inert and not re-flagged by collectServedRecords.
    const planBySource = groundedPlan({ id: "jobs/by-source" });
    const bySource = JSON.stringify([{ title: "C", _source: { source: "jobs/by-source" } }]);
    expect(() =>
      defaultProvenanceGuard.assertGrounded(projection(bySource), planBySource),
    ).not.toThrow();
  });

  it("treats a record with ONLY provenance-pointer keys as inert — no source required", () => {
    // A pure-envelope record whose only key is the provenance pointer asserts no facts
    // (recordAssertsFacts returns false, projection.ts 209-214), so it needs no grounding source.
    const plan = groundedPlan({ id: "jobs/real" });
    const body = JSON.stringify([
      { title: "Real Job", _source: "jobs/real" },
      { _source: "jobs/anything" }, // pointer-only -> inert
    ]);
    expect(() => defaultProvenanceGuard.assertGrounded(projection(body), plan)).not.toThrow();
  });

  it("does not field-trace a non-JSON (text/html) projection, only the base checks apply", () => {
    const html: Projection = {
      audience: "human-html",
      contentType: "text/html",
      body: "<ul><li>Senior Rust Engineer</li></ul>",
    };
    // Present plan + non-empty body: the html audience is not field-traced here.
    expect(() => defaultProvenanceGuard.assertGrounded(html, groundedPlan({ id: "x" }))).not.toThrow();
    // ...but the base guards still fire.
    expect(() => defaultProvenanceGuard.assertGrounded(html, null)).toThrow(UngroundedOutputError);
  });

  it("the thrown error is a named UngroundedOutputError carrying FR-014 context", () => {
    try {
      defaultProvenanceGuard.assertGrounded(projection("x"), null);
      expect.unreachable("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(UngroundedOutputError);
      expect((err as Error).name).toBe("UngroundedOutputError");
      expect((err as Error).message).toMatch(/FR-014/);
    }
  });
});

describe("sanitizeInbound / trustInbound (FR-014 — untrusted brand round-trips the same ref)", () => {
  it("brands inbound args and trustInbound returns the very same reference (brand is erased)", () => {
    const args = { team: "robotics" };
    const branded = defaultProvenanceGuard.sanitizeInbound(args);
    // brandUntrusted is a pure type-level marker: no copy, same object identity.
    expect(trustInbound(branded)).toBe(args);
  });
});
