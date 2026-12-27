import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { runExample } from "../src/run-example.js";

/**
 * T014 — the data repo is code-free (FR-020, NFR-001, acceptance #9). Walk examples/jobs-site/ and
 * assert it contains ONLY ever.yml, the jobs/ content files, and the .ever/ framework folder — zero
 * lines of application/rendering code and no package.json / src/.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..", "..", "jobs-site");

const CODE_EXT = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);

function walk(dir: string, files: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, files);
    else files.push(full);
  }
  return files;
}

describe("examples/jobs-site is a code-free data repo", () => {
  it("has no package.json and no src/ directory at the repo root", () => {
    expect(existsSync(join(REPO, "package.json"))).toBe(false);
    expect(existsSync(join(REPO, "src"))).toBe(false);
  });

  it("contains zero application/rendering code files anywhere in the tree", () => {
    const codeFiles = walk(REPO).filter((f) => CODE_EXT.has(extname(f)));
    expect(codeFiles).toEqual([]);
  });

  it("reports appCodeLineCount === 0 via the harness", async () => {
    const site = await runExample(REPO);
    expect(site.appCodeLineCount).toBe(0);
  });
});
