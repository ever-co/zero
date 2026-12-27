/**
 * @ever-zero/deploy-vercel — the `package.json` `ever` manifest mirrors the frozen `VERCEL_NEEDS` (CR-7,
 * 010-deploy-targets FR-014).
 *
 * The kernel reads a plugin's least-privilege resource declaration from its `package.json` `ever`
 * block to grant ONLY what the target asks for. The runtime constant `VERCEL_NEEDS` (target.ts) is
 * the SOURCE OF TRUTH the target instance uses; the manifest must mirror it byte-for-byte so the
 * static grant the kernel computes from the manifest can never drift from what the target actually
 * declares at run time (the `git-*` plugins already carry such an `ever` block; the deploy-* ones did
 * not — this closes that parity gap). A pure on-disk read; no IO beyond reading the manifest.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { VERCEL_NEEDS } from "./target.js";
import type { HostResourceNeeds } from "./contract.js";

/** The plugin's own `package.json`, resolved relative to THIS source file (src/ → package root). */
function readManifest(): { ever?: { provides?: unknown; needs?: HostResourceNeeds } } {
  const here = dirname(fileURLToPath(import.meta.url));
  const pkgPath = join(here, "..", "package.json");
  return JSON.parse(readFileSync(pkgPath, "utf8")) as ReturnType<typeof readManifest>;
}

describe("deploy-vercel package.json ever manifest — needs mirror VERCEL_NEEDS (CR-7, FR-014)", () => {
  it("declares the deploy capability it provides", () => {
    const manifest = readManifest();
    expect(manifest.ever?.provides).toEqual(["ever.deploy"]);
  });

  it("mirrors the frozen VERCEL_NEEDS exactly — the manifest can never drift from the constant", () => {
    const manifest = readManifest();
    // Deep-equal both directions: the static grant the kernel reads from the manifest is identical to
    // the runtime least-privilege declaration the target enforces (no over- or under-grant).
    expect(manifest.ever?.needs).toEqual(VERCEL_NEEDS);
  });

  it("references secrets BY NAME only (never an inlined value — FR-014)", () => {
    const manifest = readManifest();
    // VERCEL_NEEDS.secrets are NAMES (e.g. "VERCEL_TOKEN"); a manifest value must never look like a
    // resolved secret (no URL/token shape) — names are bare identifiers.
    for (const name of manifest.ever?.needs?.secrets ?? []) {
      expect(name).not.toMatch(/^https?:|[:/]/);
    }
  });
});
