/**
 * the protocol conflict gate's DETERMINISM (NFR-005).
 *
 * `resolveContributions` (conflict.ts) must surface a same-path conflict deterministically,
 * REGARDLESS of registration order:
 *   - the colliding CLAIMANT NAMES are sorted, so the error text + `report.claimants` are byte-stable
 *     however the two plugins happened to register (a "drop the claimant .sort()" mutant SURVIVED the
 *     prior suite, which only ever passed claimants in sorted order);
 *   - when MULTIPLE distinct paths collide, the FIRST error thrown is the lexicographically-smallest
 *     path, because the gate iterates paths in sorted order (a "drop the path .sort()" mutant SURVIVED
 *     — no prior test had two colliding paths and asserted which error wins).
 *
 * Pure data, no IO — `resolveContributions` is a deterministic detector over plain contributions.
 */

import { describe, it, expect } from "vitest";
import {
  resolveContributions,
  ProtocolConflictError,
  type NamedContribution,
} from "../src/conflict.js";

function nc(plugin: string, path: string): NamedContribution {
  return { plugin, contribution: { path, capabilities: ["read"] } };
}

describe("resolveContributions determinism (FR-017 / NFR-005)", () => {
  it("sorts colliding CLAIMANT names regardless of registration order", () => {
    // Register in DESCENDING name order; the report must still be ascending (sorted).
    const err = (() => {
      try {
        resolveContributions([nc("@z/last", "/api"), nc("@a/first", "/api")]);
        return undefined;
      } catch (e) {
        return e as ProtocolConflictError;
      }
    })();
    expect(err).toBeInstanceOf(ProtocolConflictError);
    expect(err!.report.path).toBe("/api");
    // Byte-stable sorted claimants — a dropped claimant .sort() would yield ['@z/last','@a/first'].
    expect(err!.report.claimants).toEqual(["@a/first", "@z/last"]);
    // The message lists them in the same sorted order.
    expect(err!.message).toContain("@a/first, @z/last");
  });

  it("the same conflict yields an IDENTICAL report no matter the input order", () => {
    const forward = (() => {
      try {
        resolveContributions([nc("@a/first", "/x"), nc("@z/last", "/x")]);
      } catch (e) {
        return (e as ProtocolConflictError).message;
      }
    })();
    const reversed = (() => {
      try {
        resolveContributions([nc("@z/last", "/x"), nc("@a/first", "/x")]);
      } catch (e) {
        return (e as ProtocolConflictError).message;
      }
    })();
    expect(forward).toBe(reversed);
  });

  it("when MULTIPLE paths collide, the FIRST error is the lexicographically-smallest path", () => {
    // Two independent collisions on '/zzz' and '/aaa', registered '/zzz' first. The sorted-path
    // iteration must report '/aaa' first; a dropped path .sort() would report '/zzz' (insertion order).
    const err = (() => {
      try {
        resolveContributions([
          nc("@p/one", "/zzz"),
          nc("@p/two", "/zzz"),
          nc("@p/three", "/aaa"),
          nc("@p/four", "/aaa"),
        ]);
        return undefined;
      } catch (e) {
        return e as ProtocolConflictError;
      }
    })();
    expect(err).toBeInstanceOf(ProtocolConflictError);
    expect(err!.report.path).toBe("/aaa");
  });

  it("returns the live set unchanged when there is no conflict", () => {
    const live = [nc("@p/a", "/a"), nc("@p/b", "/b")];
    expect(resolveContributions(live).live).toBe(live);
  });
});
