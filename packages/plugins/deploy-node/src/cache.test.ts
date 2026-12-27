/**
 * @ever-zero/deploy-node — cache-driver resolution (src/cache.ts).
 *
 * The cache is an ORTHOGONAL provider (§72.6, §10): this module only resolves WHICH unstorage
 * driver the node standalone runtime prefers, and declares the least-privilege network need.
 * No unstorage driver is ever instantiated here — we assert the pure mapping + the edge rejections.
 *
 * Trace: §72.6, §10, §15.3 c/d, NFR-003, Principle 9.
 */

import { describe, expect, it } from "vitest";

import { resolveNodeCacheDriver } from "./cache.js";

describe("resolveNodeCacheDriver (orthogonal CacheProvider — §72.6)", () => {
  it("maps memory + fs onto the on-disk fs driver with no network need", () => {
    for (const choice of ["memory", "fs"] as const) {
      const resolved = resolveNodeCacheDriver(choice);
      expect(resolved.unstorageDriver).toBe("fs");
      expect(resolved.choice).toBe(choice);
      // A long-running disk store needs no network grant (least-privilege — Principle 9).
      expect(resolved.network).toBeUndefined();
    }
  });

  it("maps redis onto the redis driver and declares a by-name network need (least-privilege)", () => {
    const resolved = resolveNodeCacheDriver("redis");
    expect(resolved.unstorageDriver).toBe("redis");
    expect(resolved.network).toEqual(["redis"]);
  });

  it("rejects cf-kv — it is a Workers/edge primitive, not available on the node target (§15.3 c/d)", () => {
    expect(() => resolveNodeCacheDriver("cf-kv")).toThrow(/Workers\/edge|memory, fs, redis/i);
  });
});
