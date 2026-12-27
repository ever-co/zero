import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";

/**
 * T015 — vendor independence (FR-022, Constitution Principles 8 & 9). Every provider the example
 * relies on is referenced BY TOKEN in ever.yml; swapping a token requires no code change in the repo.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const EVER_YML = join(HERE, "..", "..", "jobs-site", "ever.yml");

describe("examples/jobs-site/ever.yml selects providers by token, not vendor", () => {
  const cfg = parseYaml(readFileSync(EVER_YML, "utf8")) as {
    providers: Record<string, unknown>;
  };

  it("declares every required provider seam", () => {
    const p = cfg.providers;
    expect(p).toBeDefined();
    expect(p["grounding"]).toBeDefined();
    expect(p["cache"]).toBeDefined();
    expect(p["git"]).toBeDefined();
    expect(p["render"]).toBeDefined();
    expect(p["deploy"]).toBeDefined();
    expect(p["extractor"]).toBeDefined();
    expect(p["agent"]).toBeDefined();
  });

  it("every provider value is a capability token (name:variant), not a vendor SDK name", () => {
    const tokens: string[] = [];
    const collect = (v: unknown) => {
      if (typeof v === "string") tokens.push(v);
      else if (v && typeof v === "object")
        for (const x of Object.values(v)) collect(x);
    };
    collect(cfg.providers);
    expect(tokens.length).toBeGreaterThan(0);
    for (const t of tokens) {
      expect(t).toMatch(/^[a-z][a-z0-9-]*:[a-z0-9-]+$/); // e.g. "cache:two-layer"
    }
  });
});
