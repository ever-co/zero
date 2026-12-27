/**
 * @ever-zero/deploy-cloudflare — the `package.json` `ever` manifest mirrors the `CLOUDFLARE_NEEDS` (CR-7,
 * 010-deploy-targets FR-014).
 *
 * The kernel reads a plugin's least-privilege resource declaration from its `package.json` `ever`
 * block to grant ONLY what the target asks for. The runtime constant `CLOUDFLARE_NEEDS` (target.ts)
 * is the SOURCE OF TRUTH the target uses; the manifest must mirror it byte-for-byte so the static
 * grant the kernel computes from the manifest can never drift from what the target actually declares
 * at run time (the `git-*` plugins already carry such an `ever` block; the deploy-* ones did not —
 * this closes that parity gap). A pure on-disk read; no IO beyond reading the manifest.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { CLOUDFLARE_NEEDS } from "./target.js";
import type { HostResourceNeeds } from "./contract.js";

/** The plugin's own `package.json`, resolved relative to THIS source file (src/ → package root). */
function readManifest(): { ever?: { provides?: unknown; needs?: HostResourceNeeds } } {
  const here = dirname(fileURLToPath(import.meta.url));
  const pkgPath = join(here, "..", "package.json");
  return JSON.parse(readFileSync(pkgPath, "utf8")) as ReturnType<typeof readManifest>;
}

describe("deploy-cloudflare package.json ever manifest — needs mirror CLOUDFLARE_NEEDS (CR-7, FR-014)", () => {
  it("declares the deploy capability it provides", () => {
    const manifest = readManifest();
    expect(manifest.ever?.provides).toEqual(["ever.deploy"]);
  });

  it("mirrors CLOUDFLARE_NEEDS exactly — the manifest can never drift from the constant", () => {
    const manifest = readManifest();
    expect(manifest.ever?.needs).toEqual(CLOUDFLARE_NEEDS);
  });

  it("references secrets BY NAME only (never an inlined value — FR-014)", () => {
    const manifest = readManifest();
    for (const name of manifest.ever?.needs?.secrets ?? []) {
      expect(name).not.toMatch(/^https?:|[:/]/);
    }
  });
});
