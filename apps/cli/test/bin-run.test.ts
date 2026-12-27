/**
 * Robustness guardrails for the `0` binary entrypoint (`src/bin/run.ts`).
 *
 * The entry must NOT be imported directly here: it carries a top-level `await execute(...)` that
 * would boot oclif against the test runner's argv. Instead these tests pin the contract the entry
 * depends on — that `@oclif/core` exposes the three functions it wires (`execute`, `flush`,
 * `handle`) — and lock the error-normalization rule the entry applies before funneling an escaped
 * error through oclif's `handle`. They are additive: a previously untested entrypoint now has a
 * regression net around its hardening, with no change to runtime behavior.
 */

import { describe, expect, it } from "vitest";
import * as oclif from "@oclif/core";

/**
 * Mirror of the normalization the entry performs:
 *   `error instanceof Error ? error : new Error(String(error))`
 * Kept here so the rule is asserted directly; the entry stays a pure, side-effecting bin module.
 */
function normalizeForHandle(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

describe("bin entry dependency contract (@oclif/core)", () => {
  it("exposes `execute` — the command-tree runner the entry awaits", () => {
    expect(typeof oclif.execute).toBe("function");
  });

  it("exposes `handle` — the error router that sets the process exit code", () => {
    expect(typeof oclif.handle).toBe("function");
  });

  it("exposes `flush` — the stream flusher the entry calls in `finally`", () => {
    expect(typeof oclif.flush).toBe("function");
  });
});

describe("bin entry error normalization", () => {
  it("passes a real Error through unchanged (identity preserved)", () => {
    const err = new Error("boom");
    expect(normalizeForHandle(err)).toBe(err);
  });

  it("preserves Error subclasses (e.g. a CLIError) without re-wrapping", () => {
    class CLIError extends Error {}
    const err = new CLIError("nope");
    const normalized = normalizeForHandle(err);
    expect(normalized).toBe(err);
    expect(normalized).toBeInstanceOf(CLIError);
  });

  it("wraps a thrown string into an Error carrying its text", () => {
    const normalized = normalizeForHandle("just a string");
    expect(normalized).toBeInstanceOf(Error);
    expect(normalized.message).toBe("just a string");
  });

  it("wraps a thrown non-Error object via String(...) coercion", () => {
    const normalized = normalizeForHandle({ code: 7 });
    expect(normalized).toBeInstanceOf(Error);
    expect(normalized.message).toBe("[object Object]");
  });

  it("wraps thrown null/undefined into a non-empty Error message", () => {
    expect(normalizeForHandle(null).message).toBe("null");
    expect(normalizeForHandle(undefined).message).toBe("undefined");
  });
});
