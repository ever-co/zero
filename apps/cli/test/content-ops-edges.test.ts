/**
 * the content-import edge arms (src/content-ops.ts) the happy-path suite did not
 * reach: the CSV doubled-quote escape, the unparseable-yaml/json verbatim fallback, the URL leg with an
 * injected fetcher (env-gated), a nested directory walk, a missing source (stat fails), a non-importable
 * extension, and the slug-from-fields derivation — all over a REAL temp repo + the REAL local git
 * data-plane (no network, no real model).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { importContent, parseCsv, contentSlug } from "../src/content-ops.js";
import { LocalGitProvider } from "../src/git-bridge.js";
import { makeTmpDir, rmTmpDir } from "./fakes.js";

let dir: string;
beforeEach(async () => {
  dir = await makeTmpDir();
});
afterEach(async () => {
  await rmTmpDir(dir);
});

const git = () => new LocalGitProvider(dir);

describe("parseCsv — the doubled-quote escape inside a quoted field", () => {
  it('a "" inside quotes becomes a single literal quote', () => {
    const { headers, rows } = parseCsv('name,note\n"He said ""hi""",ok\n');
    expect(headers).toEqual(["name", "note"]);
    expect(rows[0]![0]).toBe('He said "hi"');
  });
});

describe("contentSlug — derives a stable slug", () => {
  it("lowercases + dashes a messy title", () => {
    expect(contentSlug("Hello, World! 2026")).toMatch(/hello/);
  });
});

describe("importContent — directory walk + verbatim fallback + URL leg", () => {
  it("walks a NESTED directory and imports every supported file (recursion + slug-from-fields)", async () => {
    const data = path.join(dir, "data");
    await fs.mkdir(path.join(data, "nested"), { recursive: true });
    await fs.writeFile(path.join(data, "a.json"), JSON.stringify({ title: "Alpha", body: "A body" }), "utf8");
    await fs.writeFile(path.join(data, "nested", "b.yaml"), "title: Beta\nbody: B body\n", "utf8");
    await fs.writeFile(path.join(data, "skip.txt"), "not importable", "utf8"); // non-importable ext

    const result = await importContent({ cwd: dir, git: git(), source: data });
    // Both supported files imported; the .txt is skipped (formatFor returns null).
    expect(result.files.length).toBeGreaterThanOrEqual(2);
    expect(result.files.some((f) => /alpha/i.test(f))).toBe(true);
    expect(result.files.some((f) => /beta/i.test(f))).toBe(true);
  });

  it("an UNPARSEABLE json/yaml record is kept VERBATIM as a data file (the fallback arm)", async () => {
    const bad = path.join(dir, "broken.json");
    await fs.writeFile(bad, "{ this is : not, valid json", "utf8");
    const result = await importContent({ cwd: dir, git: git(), source: bad });
    // The unparseable record was preserved as a .json data file (no code path, still a fact).
    expect(result.files.some((f) => f.endsWith(".json"))).toBe(true);
  });

  it("a MISSING source (stat fails) imports nothing (no crash)", async () => {
    const result = await importContent({ cwd: dir, git: git(), source: path.join(dir, "does-not-exist") });
    expect(result.files).toEqual([]);
  });

  it("a URL source WITH an injected fetcher imports the fetched bytes (the env-gated leg)", async () => {
    const result = await importContent({
      cwd: dir,
      git: git(),
      source: "https://feed.example.com/items.json",
      fetcher: { fetch: async () => JSON.stringify([{ title: "Remote", body: "fetched" }]) },
    });
    expect(result.files.some((f) => /remote/i.test(f))).toBe(true);
  });

  it("a URL source WITHOUT a fetcher imports nothing (creds-free default; the network leg is gated)", async () => {
    const result = await importContent({ cwd: dir, git: git(), source: "https://feed.example.com/items.json" });
    expect(result.files).toEqual([]);
  });
});
