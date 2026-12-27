/**
 * @ever-zero/deploy-node — the `package.json` `ever` manifest mirrors the node target's least-privilege
 * `needs` (CR-7, 010-deploy-targets FR-014).
 *
 * The kernel reads a plugin's least-privilege resource declaration from its `package.json` `ever`
 * block to grant ONLY what the target asks for. Unlike vercel/cloudflare (whose `needs` is a frozen
 * exported constant), the node target COMPUTES `needs` per instance (it depends on the cache driver:
 * the default `fs` driver needs no network, only the `.output` build dir + no secrets). The manifest
 * mirrors the DEFAULT instance's declaration — the one the kernel resolves before instantiating — so
 * the static grant can never drift from what a default node target actually asks for at run time
 * (the `git-*` plugins already carry such an `ever` block; the deploy-* ones did not — parity gap).
 * A pure on-disk read; no IO beyond reading the manifest.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { createNodeDeployTarget } from "./target.js";
import type { HostResourceNeeds } from "./deploy-target.js";

/** The plugin's own `package.json`, resolved relative to THIS source file (src/ → package root). */
function readManifest(): { ever?: { provides?: unknown; needs?: HostResourceNeeds } } {
  const here = dirname(fileURLToPath(import.meta.url));
  const pkgPath = join(here, "..", "package.json");
  return JSON.parse(readFileSync(pkgPath, "utf8")) as ReturnType<typeof readManifest>;
}

describe("deploy-node package.json ever manifest — needs mirror the default target (CR-7, FR-014)", () => {
  it("declares the deploy capability it provides", () => {
    const manifest = readManifest();
    expect(manifest.ever?.provides).toEqual(["ever.deploy"]);
  });

  it("mirrors the DEFAULT node target's needs exactly — the manifest can never drift", () => {
    const manifest = readManifest();
    // The default instance (fs cache, `.output`) is what the kernel grants for from the manifest.
    const defaultNeeds = createNodeDeployTarget().needs;
    expect(manifest.ever?.needs).toEqual(defaultNeeds);
  });

  it("declares no secrets and no network for a default (fs-cache) standalone server (FR-014)", () => {
    const manifest = readManifest();
    // A default standalone Node server needs no host secrets and no network egress (only fs).
    expect(manifest.ever?.needs?.secrets ?? []).toEqual([]);
    expect(manifest.ever?.needs?.network).toBeUndefined();
    expect(manifest.ever?.needs?.filesystem).toEqual([".output"]);
  });
});
