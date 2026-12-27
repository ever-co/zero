/**
 * Untrusted-by-construction + Standard-Schema description-layer conformance.
 * @ever-zero/core · packages/core/test/untrusted.test.ts
 *
 * B5 / NFR-007 / Appendix F: model output and grounding data are `Untrusted<>` such that no API
 * path lets the runtime treat them as trusted without an explicit `unwrap`; the brand carries NO
 * enforcement (the policy gate, feature 016, enforces). FR-013: the same field definitions are
 * described against the validator-agnostic `StandardSchema` — no Zod imported.
 */

import { describe, it, expect } from "vitest";

import {
  brandUntrusted,
  unwrap,
  makeSourceRef,
  isSchemaSuccess,
  validate,
} from "../src/index.js";
import type {
  Untrusted,
  SourceRef,
  StandardSchema,
} from "../src/index.js";

describe("Untrusted<T> brand", () => {
  it("brands and unwraps the SAME reference (no copy, no enforcement)", () => {
    const raw = { id: "x", secret: 42 };
    const branded: Untrusted<typeof raw> = brandUntrusted(raw);
    expect(unwrap(branded)).toBe(raw); // identity preserved — pure type-level marking
  });

  it("a branded SourceRef is structurally readable but carries no methods", () => {
    const ref: SourceRef = makeSourceRef({ id: "fact-1", snippet: "hello" });
    expect(ref.id).toBe("fact-1");
    const record = ref as unknown as Record<string, unknown>;
    for (const k of Object.keys(ref as object)) {
      expect(typeof record[k]).not.toBe("function");
    }
  });

  it("TYPE: a raw T is NOT assignable to Untrusted<T> without branding (compile-time)", () => {
    const raw = { id: "x" };
    // @ts-expect-error — the brand cannot be skipped; a bare value is not Untrusted<>.
    const bad: Untrusted<typeof raw> = raw;
    void bad;
    expect(true).toBe(true);
  });

  it("TYPE: unwrap is the SANCTIONED boundary that drops the brand to a trusted T", () => {
    // `Untrusted<T> = T & { [brand] }` is, by intersection, structurally still a `T` (the source
    // docstring: "structurally `T`"). The brand's real protection is the OTHER direction (a raw T
    // is not Untrusted<T> — asserted above): it stops the runtime accidentally MINTING trust. The
    // explicit, reviewable way to drop the brand is `unwrap` — the single trust boundary.
    const branded = brandUntrusted({ id: "x" });
    const trusted: { id: string } = unwrap(branded);
    expect(trusted.id).toBe("x");
  });
});

describe("StandardSchema description layer (FR-013)", () => {
  const okSchema: StandardSchema<{ n: number }> = {
    "~standard": {
      version: 1,
      vendor: "fake",
      validate: (value: unknown) => {
        if (typeof value === "object" && value !== null && typeof (value as { n?: unknown }).n === "number") {
          return { value: value as { n: number } };
        }
        return { issues: [{ message: "expected { n: number }" }] };
      },
    },
  };

  it("validate() returns a success result for valid input", async () => {
    const result = await validate(okSchema, { n: 1 });
    expect(isSchemaSuccess(result)).toBe(true);
    if (isSchemaSuccess(result)) expect(result.value.n).toBe(1);
  });

  it("validate() returns issues for invalid input (no throw, no vendor coupling)", async () => {
    const result = await validate(okSchema, { n: "nope" });
    expect(isSchemaSuccess(result)).toBe(false);
    if (!isSchemaSuccess(result)) expect(result.issues[0]!.message).toContain("expected");
  });
});
