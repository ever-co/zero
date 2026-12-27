/**
 * @ever-zero/compliance-sec — T012: a non-conforming / absent / too-short-retention sink FAILS CLOSED.
 *
 * Creds-free / offline-deterministic. The 17a-4 conformance check (sinkConformsTo17a4) is the
 * package-internal handshake layered over the engine: a sink that is absent, cannot guarantee
 * write-once / tamper-evidence / reproducibility, or whose retention window is shorter than required
 * is NON-CONFORMING and never reported conforming (NFR-002). The failing axes are surfaced honestly.
 */

import { describe, expect, it } from "vitest";

import {
  defaultSec17a4Profile,
  sinkConformsTo17a4,
  inMemorySec17a4Sink,
} from "../src/index.js";
import type { Sec17a4SinkCapabilities } from "../src/index.js";

const profile = defaultSec17a4Profile();

describe("@ever-zero/compliance-sec — 17a-4 sink fails closed (T012, FR-006/NFR-002)", () => {
  it("the conforming in-memory sink PASSES the profile", () => {
    const verdict = sinkConformsTo17a4(inMemorySec17a4Sink().capabilities(), profile);
    expect(verdict.conforms).toBe(true);
    expect(verdict.failing).toHaveLength(0);
  });

  it("an ABSENT sink (undefined capabilities) is non-conforming (fail closed)", () => {
    const verdict = sinkConformsTo17a4(undefined, profile);
    expect(verdict.conforms).toBe(false);
    expect(verdict.failing.length).toBeGreaterThan(0);
  });

  it("a sink missing write-once is non-conforming, with write-once in the failing axes", () => {
    const caps: Sec17a4SinkCapabilities = {
      writeOnce: false,
      tamperEvident: true,
      retentionWindow: { years: 6 },
      reproducible: true,
    };
    const verdict = sinkConformsTo17a4(caps, profile);
    expect(verdict.conforms).toBe(false);
    expect(verdict.failing.join(" ")).toMatch(/write.?once/i);
  });

  it("a sink missing tamper-evidence or reproducibility is non-conforming", () => {
    const caps: Sec17a4SinkCapabilities = {
      writeOnce: true,
      tamperEvident: false,
      retentionWindow: { years: 6 },
      reproducible: false,
    };
    const verdict = sinkConformsTo17a4(caps, profile);
    expect(verdict.conforms).toBe(false);
    expect(verdict.failing.length).toBeGreaterThanOrEqual(2);
  });

  it("a sink with a TOO-SHORT retention window is non-conforming (NFR-002)", () => {
    const tooShort: Sec17a4SinkCapabilities = {
      writeOnce: true,
      tamperEvident: true,
      retentionWindow: { years: 1 }, // below the profile's floor
      reproducible: true,
    };
    const verdict = sinkConformsTo17a4(tooShort, profile);
    expect(verdict.conforms).toBe(false);
    expect(verdict.failing.join(" ")).toMatch(/retention/i);
  });

  it("never returns conforming for a sink missing ANY axis (no silent downgrade)", () => {
    const caps: Sec17a4SinkCapabilities = {
      writeOnce: true,
      tamperEvident: true,
      retentionWindow: { years: 6 },
      reproducible: false,
    };
    expect(sinkConformsTo17a4(caps, profile).conforms).toBe(false);
  });
});
