import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * T041 — the CON-001 composition audit. The example must introduce NO bespoke render/cache/extraction
 * path and import NO vendor SDK in the data repo: every render/cache/prebake/extraction call routes
 * through a composing-feature seam, and examples/jobs-site/ stays code-free (FR-020, FR-022,
 * Constitution Principles 1/8/9).
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..", "..", "jobs-site");
const SRC = join(HERE, "..", "src");

function walk(dir: string, files: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, files);
    else files.push(full);
  }
  return files;
}

describe("CON-001 composition audit", () => {
  it("the data repo imports no vendor SDK and contains no code", () => {
    const codeFiles = walk(REPO).filter((f) =>
      [".ts", ".js", ".mjs", ".cjs", ".tsx", ".jsx"].includes(extname(f)),
    );
    expect(codeFiles).toEqual([]);
  });

  it("every composing-feature call in the harness goes through a seam (src/seams/)", () => {
    // The harness must not implement its own render/cache/extraction; it delegates to the seams.
    const runExampleSrc = readFileSync(
      join(SRC, "run-example.ts"),
      "utf8",
    );
    expect(runExampleSrc).toMatch(/from "\.\/seams\/importer\.js"/);
    expect(runExampleSrc).toMatch(/from "\.\/seams\/runtime\.js"/);
    expect(runExampleSrc).toMatch(/from "\.\/seams\/prebake\.js"/);
    expect(runExampleSrc).toMatch(/from "\.\/seams\/self-improvement\.js"/);
  });

  it("no source file imports a model/vendor SDK directly", () => {
    const banned =
      /from "(openai|@anthropic-ai\/sdk|@google\/generative-ai|cohere-ai|langchain)"/;
    for (const f of walk(SRC).filter((f) => extname(f) === ".ts")) {
      expect(readFileSync(f, "utf8")).not.toMatch(banned);
    }
  });
});
