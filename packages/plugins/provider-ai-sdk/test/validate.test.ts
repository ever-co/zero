/**
 * validate.ts — the validate-or-repair boundary (FR-005, NFR-001, Principle 3).
 *
 * Acceptance scenario 3: a structured Output is validated against the kit schema before accept;
 * a failure is repaired or rejected — never passed through. Edge case: repair exhaustion REJECTS
 * with a fatal validation-exhausted error.
 */

import { describe, expect, it, vi } from "vitest";
import { validateOnce, validateOrRepair } from "../src/validate.js";
import { AgentError } from "../src/gateway.js";
import { planSchema, validPlan, invalidPlan } from "./fixtures.js";

describe("validateOnce", () => {
  it("returns ok:true with the parsed value for a valid candidate", async () => {
    const r = await validateOnce(planSchema, validPlan);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toEqual(validPlan);
  });

  it("returns ok:false with issues for an invalid candidate", async () => {
    const r = await validateOnce(planSchema, invalidPlan);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.length).toBeGreaterThan(0);
  });
});

describe("validateOrRepair", () => {
  const policy = { maxAttempts: 2, onExhaustion: "reject" as const };

  it("accepts a valid initial object without ever calling repair", async () => {
    const repair = vi.fn();
    const validate = vi.fn();
    const out = await validateOrRepair({
      schema: planSchema,
      initial: validPlan,
      policy,
      repair,
      events: { onValidate: validate },
    });
    expect(out).toEqual(validPlan);
    expect(repair).not.toHaveBeenCalled();
    expect(validate).toHaveBeenCalledWith(true);
  });

  // Scenario 3: an invalid Output is REPAIRED (re-prompt) and the corrected object is accepted.
  it("repairs an invalid initial object and returns the corrected value", async () => {
    const repair = vi.fn(async () => validPlan); // model returns a valid object on retry
    const onRepair = vi.fn();
    const out = await validateOrRepair({
      schema: planSchema,
      initial: invalidPlan,
      policy,
      repair,
      events: { onRepair },
    });
    expect(out).toEqual(validPlan);
    expect(repair).toHaveBeenCalledTimes(1);
    // repair attempt is numbered starting at 1, with the validation issues passed in.
    expect(repair.mock.calls[0]?.[1]).toBe(1);
    expect(Array.isArray(repair.mock.calls[0]?.[0])).toBe(true);
    expect(onRepair).toHaveBeenCalledWith(1, true);
  });

  // Edge case: exhausting the bound REJECTS — invalid output never passes through (FR-005).
  it("rejects with a fatal validation-exhausted error after maxAttempts repairs fail", async () => {
    const repair = vi.fn(async () => invalidPlan); // never gets it right
    const err = await validateOrRepair({
      schema: planSchema,
      initial: invalidPlan,
      policy,
      repair,
    }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(AgentError);
    expect((err as AgentError).code).toBe("validation-exhausted");
    expect((err as AgentError).fatal).toBe(true);
    // attempts 1 and 2 were tried (the bound), then rejection.
    expect(repair).toHaveBeenCalledTimes(policy.maxAttempts);
  });

  it("short-circuits to rejection when repair returns undefined (no repair channel)", async () => {
    const repair = vi.fn(async () => undefined);
    const err = await validateOrRepair({
      schema: planSchema,
      initial: invalidPlan,
      policy,
      repair,
    }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(AgentError);
    expect((err as AgentError).code).toBe("validation-exhausted");
    expect(repair).toHaveBeenCalledTimes(1); // gave up after the first undefined
  });

  it("never returns an invalid object — the only success path is a schema-valid value", async () => {
    // A repair that flips to valid on the 2nd attempt is accepted exactly at that point.
    let calls = 0;
    const repair = vi.fn(async () => (++calls >= 2 ? validPlan : invalidPlan));
    const out = await validateOrRepair({
      schema: planSchema,
      initial: invalidPlan,
      policy,
      repair,
    });
    expect(out).toEqual(validPlan);
    expect(repair).toHaveBeenCalledTimes(2);
  });

  it("surfaces an actionable issue summary (path: message) in the rejection error", async () => {
    const err = await validateOrRepair({
      schema: planSchema,
      initial: invalidPlan, // missing required `title`
      policy: { maxAttempts: 0, onExhaustion: "reject" },
      repair: vi.fn(async () => invalidPlan),
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AgentError);
    // The summary names the failing field path so the failure is debuggable.
    expect((err as AgentError).message).toContain("title");
  });

  it("clamps a non-finite maxAttempts to a finite loop (validates the original once, then rejects)", async () => {
    const repair = vi.fn(async () => invalidPlan);
    const err = await validateOrRepair({
      schema: planSchema,
      initial: invalidPlan,
      // A pathological bound must not loop forever — it clamps to 0 (validate once, reject).
      policy: { maxAttempts: Number.POSITIVE_INFINITY as unknown as number, onExhaustion: "reject" },
      repair,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AgentError);
    expect((err as AgentError).code).toBe("validation-exhausted");
    expect(repair).not.toHaveBeenCalled(); // clamped to 0 repairs
  });
});
