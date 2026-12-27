/**
 * plugin discovery's DEFAULT module loader + entry resolution.
 *
 * The existing discovery suite always INJECTS `importPackage`, so the real `defaultImport` chain
 * (`resolveEntry` → `pickExportEntry` → `resolveConditions`) was never exercised: a mutant that
 * broke the NESTED conditional-exports recursion, the condition priority, or the subpath (`.`)
 * lookup all SURVIVED. These tests drive `discoverPlugins` with NO injected importer against a real
 * scaffolded ESM plugin on disk, so `load()` performs a genuine dynamic import resolved through the
 * package's `exports` field — closing those survivors (FR-011/012/013, D6).
 *
 * Real filesystem + real dynamic import; the only writes are a throwaway node_modules tree under the
 * OS tmp dir, removed in afterAll.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { discoverPlugins } from "../src/index.js";

let root: string;
let nm: string;

async function writeFileEnsuring(file: string, content: string): Promise<void> {
  await mkdir(join(file, ".."), { recursive: true });
  await writeFile(file, content, "utf8");
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "ever-disc-defimport-"));
  nm = join(root, "node_modules");

  // (A) A plugin whose entry is reachable ONLY through a NESTED conditional-exports map:
  //   exports: { ".": { "node": { "import": "./lib/entry.mjs" } } }
  // resolveConditions must recurse node → import to find ./lib/entry.mjs. A non-recursing or
  // wrong-priority resolver returns the wrong path (or undefined → fallback index.js) and the
  // dynamic import fails or loads the wrong module.
  const nested = join(nm, "ever-plugin-nested");
  await mkdir(nested, { recursive: true });
  await writeFile(
    join(nested, "package.json"),
    JSON.stringify({
      name: "ever-plugin-nested",
      type: "module",
      exports: { ".": { node: { import: "./lib/entry.mjs" } } },
      // A WRONG fallback that must NOT be chosen if exports resolves correctly.
      main: "./wrong-main.js",
      ever: { provides: ["ever.nested.provider"] },
    }),
    "utf8",
  );
  await writeFileEnsuring(
    join(nested, "lib", "entry.mjs"),
    `export default { name: "ever-plugin-nested", marker: "from-nested-exports" };\n`,
  );
  // The wrong-main, if ever loaded, exports a DIFFERENT marker so a mis-resolution is observable.
  await writeFileEnsuring(
    join(nested, "wrong-main.js"),
    `export default { name: "ever-plugin-nested", marker: "from-wrong-main" };\n`,
  );

  // (B) A plugin with NO exports field — entry resolution must fall back to `main`.
  const mainOnly = join(nm, "ever-plugin-mainonly");
  await mkdir(mainOnly, { recursive: true });
  await writeFile(
    join(mainOnly, "package.json"),
    JSON.stringify({
      name: "ever-plugin-mainonly",
      type: "module",
      main: "./dist/main.mjs",
      ever: { provides: ["ever.mainonly.provider"] },
    }),
    "utf8",
  );
  await writeFileEnsuring(
    join(mainOnly, "dist", "main.mjs"),
    `export default { name: "ever-plugin-mainonly", marker: "from-main" };\n`,
  );
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("discoverPlugins default importer — entry resolution through `exports` (FR-013)", () => {
  it("resolves a NESTED conditional-exports entry and load() imports THAT module (not main)", async () => {
    const found = await discoverPlugins({ root }); // NO injected importer → real defaultImport
    const nested = found.find((f) => f.name === "ever-plugin-nested");
    expect(nested).toBeDefined();

    const loaded = (await nested!.load()) as { name: string; marker: string };
    expect(loaded.name).toBe("ever-plugin-nested");
    // The recursion (node → import) must have picked ./lib/entry.mjs, NOT the wrong `main`.
    expect(loaded.marker).toBe("from-nested-exports");
  });

  it("falls back to `main` when there is no exports field", async () => {
    const found = await discoverPlugins({ root });
    const mainOnly = found.find((f) => f.name === "ever-plugin-mainonly");
    expect(mainOnly).toBeDefined();

    const loaded = (await mainOnly!.load()) as { name: string; marker: string };
    expect(loaded.marker).toBe("from-main");
  });
});
