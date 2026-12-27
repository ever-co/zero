/**
 * stream.ts — adapter StreamChunk -> core Delta lowering (FR-011, data-model §4).
 *
 * Key invariant: on `error` we do NOT emit a `final` (the agent rejects the iterator instead),
 * so the runtime never mistakes a failed stream for completion. Partials and loop events lower
 * to `partial`; the validated terminal Output lowers to `final`.
 */

import { describe, expect, it } from "vitest";
import {
  chunkToDelta,
  partialChunk,
  loopEventToChunk,
  toCoreOutput,
} from "../src/stream.js";
import type { StructuredOutput } from "../src/output.js";
import { planSchema, validPlan } from "./fixtures.js";

const schema = planSchema as never;

function structured(): StructuredOutput<typeof validPlan> {
  return { plan: validPlan, provenance: [{ source: "jobs.md" }], meta: { kitVersion: "1.0.0" } };
}

describe("chunkToDelta", () => {
  it("lowers a partial-object chunk to a core partial delta carrying the half-arrived plan", () => {
    const d = chunkToDelta(partialChunk({ title: "Hel" }), schema);
    expect(d).toEqual({ kind: "partial", patch: { partialPlan: { title: "Hel" } } });
  });

  it("lowers a tool-call chunk to a COUNTABLE core tool-call delta (the bounded-loop observer, §16b.3)", () => {
    const d = chunkToDelta({ kind: "tool-call", tool: "list_jobs", args: { team: "robotics" } }, schema);
    // A real tool invocation surfaces as the core `{ kind: "tool-call", name }` so a counting consumer
    // (the 017 trajectory recorder) can tally it for the §9.1 anti-thrash budget — not an opaque partial.
    expect(d).toEqual({ kind: "tool-call", name: "list_jobs" });
  });

  it("lowers a tool-result chunk to a partial delta", () => {
    const d = chunkToDelta({ kind: "tool-result", tool: "list_jobs", result: [1, 2] }, schema);
    expect(d).toEqual({
      kind: "partial",
      patch: { toolResult: { tool: "list_jobs", result: [1, 2] } },
    });
  });

  it("lowers a final chunk to a core final delta carrying the validated Output", () => {
    const d = chunkToDelta({ kind: "final", output: structured() }, schema);
    expect(d?.kind).toBe("final");
    if (d?.kind === "final") {
      // The branded Output exposes the validated plan as its payload.
      expect(d.output).toBeDefined();
    }
  });

  // Edge case: an error must NOT become a `final` — it yields nothing; the iterator rejects.
  it("returns undefined for an error chunk (never a fabricated final)", () => {
    const d = chunkToDelta(
      { kind: "error", error: { code: "gateway-exhausted", message: "boom", fatal: true } },
      schema,
    );
    expect(d).toBeUndefined();
  });
});

describe("loopEventToChunk", () => {
  it("maps a tool-call loop event to a tool-call chunk", () => {
    expect(loopEventToChunk({ kind: "tool-call", tool: "t", args: { a: 1 } })).toEqual({
      kind: "tool-call",
      tool: "t",
      args: { a: 1 },
    });
  });

  it("maps a tool-result loop event to a tool-result chunk", () => {
    expect(loopEventToChunk({ kind: "tool-result", tool: "t", result: 9 })).toEqual({
      kind: "tool-result",
      tool: "t",
      result: 9,
    });
  });
});

describe("toCoreOutput", () => {
  it("brands a StructuredOutput as a core Output whose plan is the kit plan tree", () => {
    const out = toCoreOutput(structured(), schema);
    expect(out).toBeDefined();
    // makeOutput brands an Untrusted<OutputPayload>; the payload is non-null/object.
    expect(typeof out).toBe("object");
  });
});
