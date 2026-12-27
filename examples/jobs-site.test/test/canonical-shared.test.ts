import { describe, expect, it } from "vitest";

import { createRuntimeFake } from "../src/seams/runtime.js";

/**
 * T013 — canonical shared render vs personalized namespace (FR-019, NFR-007, acceptance #10).
 */
describe("canonical vs personalized render", () => {
  const runtime = createRuntimeFake();

  it("crawler/anon resolve to the canonical shared render with JobPosting", () => {
    const crawler = runtime.resolve("/jobs", "crawler", "anon");
    expect(runtime.renderPolicy.canonicalShared(crawler)).toBe(true);
    const proj = runtime.project(runtime.plan("/jobs", []), "crawler");
    expect(proj.structuredData).toBe("JobPosting");
  });

  it("a personalized render lives in a per-(route, visitorClass) namespace, never the shared key", () => {
    const personalized = runtime.resolve("/jobs", "human-html", "eu-senior-backend");
    const ns = runtime.renderPolicy.personalizedNamespace(personalized);
    expect(ns).toBe("/jobs::eu-senior-backend");
    expect(runtime.renderPolicy.canonicalShared(personalized)).toBe(false);
  });

  it("no identity claim ever enters the cache key", () => {
    const personalized = runtime.resolve("/jobs", "human-html", "eu-senior-backend");
    const key = runtime.cacheKeyFor(personalized, "sha256:abcd");
    const serialized = JSON.stringify(key);
    expect(serialized).not.toMatch(/email|name|sub/);
  });
});
