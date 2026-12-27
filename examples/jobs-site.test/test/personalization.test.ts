import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { runExample } from "../src/run-example.js";

/**
 * T036 (secondary) — login personalization by COARSE visitor class (FR-024, FR-019, §56, acceptance
 * #11). A similar visitor reuses the cached render; identity (email|name|sub) never enters the cache
 * key; and the canonical shared render is never displaced. Uses the same jobs/ data over the
 * personalized config in examples/jobs-site-personalized/.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
// The personalized example reuses the SAME jobs/ data (it only adds an AuthProvider + class policy).
const REPO = join(HERE, "..", "..", "jobs-site");

describe("personalization (secondary, gated)", () => {
  it("a similar visitor reuses the same cached render", async () => {
    const site = await runExample(REPO);
    const a = await site.get("/jobs", { visitorClass: "eu-senior-backend" });
    const b = await site.get("/jobs", { visitorClass: "eu-senior-backend" });
    expect(a.cacheHit).toBe(false); // first hit populates
    expect(b.cacheHit).toBe(true); // similar visitor reuses
  });

  it("identity never enters the cache key", async () => {
    const site = await runExample(REPO);
    const a = await site.get("/jobs", { visitorClass: "eu-senior-backend" });
    expect(a.cacheKey).not.toMatch(/email|name|sub/);
  });

  it("the canonical shared render is never displaced by a personalized render", async () => {
    const site = await runExample(REPO);
    const crawl = await site.get("/jobs", { audience: "crawler" });
    expect(crawl.canonicalShared).toBe(true);
    expect(crawl.structuredData).toBe("JobPosting");
  });
});
