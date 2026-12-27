/**
 * assertCommittedOnly (012 FR-009/NFR-002) — re-asserted at the package boundary.
 *
 * The build/warm prebake decision MUST be computed from committed inputs and MUST NOT reach a
 * production DB. The runtime guard rejects a non-`file://` URL scheme with a `WarmReachedDbError`. We
 * re-assert it here (the package re-exports it) so a consumer importing only `@ever-zero/traffic-prerender`
 * gets the same loud failure.
 */

import { describe, it, expect } from "vitest";
import { assertCommittedOnly, WarmReachedDbError } from "../src/index.js";

describe("assertCommittedOnly — no DB at build (FR-009/NFR-002)", () => {
  it("throws WarmReachedDbError for a live DB connection string", () => {
    expect(() => assertCommittedOnly("db://prod")).toThrow(WarmReachedDbError);
    expect(() => assertCommittedOnly("postgres://user@host/db")).toThrow(WarmReachedDbError);
    expect(() => assertCommittedOnly("https://api.example.com")).toThrow(WarmReachedDbError);
  });

  it("PASSES a committed file artifact path", () => {
    expect(() => assertCommittedOnly("file://.ever/traffic/latest.json")).not.toThrow();
    // A bare relative path (no URL scheme) is a committed file, not a DB.
    expect(() => assertCommittedOnly(".ever/traffic/latest.json")).not.toThrow();
  });
});
