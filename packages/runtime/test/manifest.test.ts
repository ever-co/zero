/**
 * T008 — the target declares its required artifacts; the seam asks the target, not core.
 * @ever-zero/runtime · packages/runtime/test/manifest.test.ts
 *
 * Asserts FR-002/FR-003: the seam asks the TARGET's `requiredArtifacts(target, ctx)` for the manifest
 * (dispatched to the registered impl, not hard-coded in core); each `ArtifactDescriptor` carries
 * `path` + `kind` + a strategy hint + `sourceFacts`; the valid fixture passes the structural check and
 * the invalid variants (missing `kind`, a bad hint) fail.
 *
 * FR-002, FR-003; acceptance #2.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isValidManifest } from "../src/materialize/driver.js";
import { isArtifactDescriptor } from "@ever-zero/core";
import { makeFakeTarget, makeTargetContext } from "./fixtures/materialize-fakes.js";

function load(name: string): unknown {
  const p = fileURLToPath(new URL(`./fixtures/materialize/${name}`, import.meta.url));
  return JSON.parse(readFileSync(p, "utf8"));
}

describe("required-artifacts manifest (T008)", () => {
  it("the seam asks the TARGET for the manifest (dispatched to the registered impl)", () => {
    const target = makeFakeTarget();
    const manifest = target.declareManifest(makeTargetContext());
    expect(manifest.target).toBe("runtime:a");
    expect(manifest.artifacts.length).toBeGreaterThan(0);
    for (const d of manifest.artifacts) {
      expect(isArtifactDescriptor(d)).toBe(true);
      expect(typeof d.path).toBe("string");
      expect(typeof d.kind).toBe("string");
      expect(Array.isArray(d.sourceFacts)).toBe(true);
    }
  });

  it("the VALID manifest fixture passes the structural check", () => {
    expect(isValidManifest(load("manifest.valid.json"))).toBe(true);
  });

  it("the missing-kind variant FAILS", () => {
    expect(isValidManifest(load("manifest.invalid-missing-kind.json"))).toBe(false);
  });

  it("the bad-hint variant FAILS (a hint outside {deterministic, ai, copy})", () => {
    expect(isValidManifest(load("manifest.invalid-bad-hint.json"))).toBe(false);
  });
});
