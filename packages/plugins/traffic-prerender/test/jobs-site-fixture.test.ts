/**
 * The committed `examples/jobs-site/.ever/traffic/` fixture (012 FR-003/004) — DATA only (no
 * package.json; these example repos are code-free by design).
 *
 * REAL test: the shipped fixture artifacts (the dated summary + latest.json) MUST validate against the
 * committed schema and rank coherently with the jobs-site content, so the example is a faithful,
 * loadable demonstration of the committed `.ever/traffic/` write-back (not a stale/broken sample).
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import {
  safeValidateArtifact,
  selectPrebakeTargets,
  type RouteManifest,
} from "../src/index.js";

// The repo root, four levels up from packages/plugins/traffic-prerender/test/.
const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const trafficDir = join(repoRoot, "examples", "jobs-site", ".ever", "traffic");

function readArtifact(file: string): unknown {
  return JSON.parse(readFileSync(join(trafficDir, file), "utf8"));
}

/** The jobs-site route manifest (its content routes + the hot /jobs/:id pages the demand summary names). */
const jobsSiteManifest: RouteManifest = {
  version: "1",
  routes: [
    "/",
    "/jobs",
    "/jobs/senior-rust",
    "/jobs/staff-sre",
    "/jobs/backend-engineer",
    "/jobs/design-lead",
    "/jobs/seasonal-intern",
  ].map((pattern) => ({ pattern, parameterized: false })),
};

describe("examples/jobs-site/.ever/traffic/ fixture (FR-003/004)", () => {
  it("the dated summary AND latest.json both validate against the committed schema", () => {
    for (const file of ["summary@2026-06-16T00-00-00.000Z.json", "latest.json"]) {
      const result = safeValidateArtifact(readArtifact(file));
      expect(result.ok, `${file} should validate`).toBe(true);
      if (result.ok) expect(result.artifact.routes.length).toBeGreaterThan(0);
    }
  });

  it("latest.json ranks coherently with the jobs-site content (the hot /jobs pages bake first)", () => {
    const parsed = safeValidateArtifact(readArtifact("latest.json"));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const head = selectPrebakeTargets(parsed.artifact, jobsSiteManifest, 5).map((t) => t.route);
    // The promotion-marked candidates bake first (FR-013), then the demand head — /jobs is the hottest.
    expect(head[0]).toBe("/jobs");
    expect(head).toContain("/jobs/senior-rust");
    expect(head).toContain("/jobs/staff-sre");
    // The one-hit tail (/jobs/seasonal-intern) is NOT in the top-5 head.
    expect(head).not.toContain("/jobs/seasonal-intern");
  });

  it("the fixture intersects the manifest (no phantom routes baked)", () => {
    const parsed = safeValidateArtifact(readArtifact("latest.json"));
    if (!parsed.ok) throw new Error("fixture invalid");
    const valid = new Set(jobsSiteManifest.routes.map((r) => r.pattern));
    const head = selectPrebakeTargets(parsed.artifact, jobsSiteManifest);
    for (const t of head) expect(valid.has(t.route)).toBe(true);
  });
});
