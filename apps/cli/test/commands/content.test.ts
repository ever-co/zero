/**
 * `0 content` now performs REAL bulk DATA import + read-only schema validation (re-audit #5): it
 * previously returned a shape-only `{ phase, action, target }` (the body was deferred to M2). These
 * tests assert REAL effects, creds-free (the REAL local git floor against a tmp working dir):
 *
 *   - IMPORT: a CSV / JSON / a directory of records is bulk-imported into REAL content/*.md files on
 *     disk and committed as ONE reviewable DATA diff (a real 40-char sha) — DATA, never code;
 *   - VALIDATE: a read-only schema check over content/ REJECTS malformed YAML/JSON/frontmatter, passes
 *     a well-formed (or empty) content/, and NEVER mutates the repo (`mutated: false`).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import * as git from "isomorphic-git";
import * as nodeFs from "node:fs";
import { importContent, validateContent, parseCsv } from "../../src/content-ops.js";
import { LocalGitProvider } from "../../src/git-bridge.js";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";

describe("parseCsv — a dependency-free CSV reader (unit)", () => {
  it("reads headers + rows, honoring quoted commas", () => {
    const { headers, rows } = parseCsv(`title,price\n"Widget, Deluxe",9.99\nGadget,5`);
    expect(headers).toEqual(["title", "price"]);
    expect(rows[0]).toEqual(["Widget, Deluxe", "9.99"]);
    expect(rows[1]).toEqual(["Gadget", "5"]);
  });
});

describe("importContent — REAL bulk DATA import (re-audit #5, creds-free)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("imports a CSV into one REAL content/*.md record per row, committed as ONE diff", async () => {
    await fs.writeFile(
      path.join(dir, "products.csv"),
      `slug,title,price\nwidget,Widget,9.99\ngadget,Gadget,5.00`,
      "utf8",
    );
    const result = await importContent({ cwd: dir, git: new LocalGitProvider(dir), source: "products.csv" });

    expect(result.wroteCode).toBe(false);
    expect(result.files.sort()).toEqual(["content/gadget.md", "content/widget.md"]);
    expect(result.commit).toMatch(/^[0-9a-f]{40}$/);

    // the records are REAL files on disk with frontmatter from the CSV columns.
    const widget = await fs.readFile(path.join(dir, "content", "widget.md"), "utf8");
    expect(widget).toContain("title: Widget");
    expect(widget).toContain("price: 9.99");

    // the import landed in HEAD (git tracked it — DATA, never code).
    const status = await git.status({ fs: nodeFs, dir, filepath: "content/widget.md" });
    expect(status).toBe("unmodified");
  });

  it("imports a JSON array into one content record per object", async () => {
    await fs.writeFile(
      path.join(dir, "data.json"),
      JSON.stringify([
        { slug: "alpha", title: "Alpha", body: "First." },
        { slug: "beta", title: "Beta", body: "Second." },
      ]),
      "utf8",
    );
    const result = await importContent({ cwd: dir, git: new LocalGitProvider(dir), source: "data.json" });
    expect(result.files.sort()).toEqual(["content/alpha.md", "content/beta.md"]);
    const alpha = await fs.readFile(path.join(dir, "content", "alpha.md"), "utf8");
    expect(alpha).toContain("First.");
  });

  it("imports a DIRECTORY of records (every importable file under it)", async () => {
    const src = path.join(dir, "import-me");
    await fs.mkdir(src, { recursive: true });
    await fs.writeFile(path.join(src, "one.md"), "# One\n", "utf8");
    await fs.writeFile(path.join(src, "two.json"), JSON.stringify({ slug: "two", body: "Two." }), "utf8");
    const result = await importContent({ cwd: dir, git: new LocalGitProvider(dir), source: "import-me" });
    expect(result.files).toContain("content/one.md");
    expect(result.files).toContain("content/two.md");
    expect(result.imported.length).toBe(2);
  });

  it("a URL source with NO fetcher is a no-op import (the env-gated LIVE leg is not run)", async () => {
    const result = await importContent({
      cwd: dir,
      git: new LocalGitProvider(dir),
      source: "https://example.com/feed.json",
    });
    // creds-free default does NOT hit the network: nothing imported, no commit.
    expect(result.files).toEqual([]);
    expect(result.commit).toBe("");
  });

  it("runs the LIVE fetch leg when a fetcher is injected (opted in)", async () => {
    const result = await importContent({
      cwd: dir,
      git: new LocalGitProvider(dir),
      source: "https://example.com/post.md",
      fetcher: { fetch: async () => "# Remote Post\nFetched body." },
    });
    expect(result.files).toContain("content/post.md");
    const post = await fs.readFile(path.join(dir, "content", "post.md"), "utf8");
    expect(post).toContain("Fetched body.");
  });
});

describe("validateContent — read-only schema check over content/ (re-audit #5)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
    await fs.mkdir(path.join(dir, "content"), { recursive: true });
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("a well-formed content/ reports NO errors and is READ-ONLY", async () => {
    await fs.writeFile(path.join(dir, "content", "ok.md"), "---\ntitle: OK\n---\n\nBody.", "utf8");
    await fs.writeFile(path.join(dir, "content", "data.json"), JSON.stringify({ a: 1 }), "utf8");
    const before = (await fs.readdir(path.join(dir, "content"))).sort();
    const report = await validateContent(dir);
    expect(report.ok).toBe(true);
    expect(report.errors).toEqual([]);
    expect(report.checked).toBe(2);
    expect(report.mutated).toBe(false);
    // nothing written.
    expect((await fs.readdir(path.join(dir, "content"))).sort()).toEqual(before);
  });

  it("REJECTS malformed JSON as a schema error", async () => {
    await fs.writeFile(path.join(dir, "content", "broken.json"), "{ not json", "utf8");
    const report = await validateContent(dir);
    expect(report.ok).toBe(false);
    expect(report.errors[0]!.path).toBe("content/broken.json");
    expect(report.errors[0]!.message).toMatch(/not valid JSON/);
    expect(report.mutated).toBe(false);
  });

  it("REJECTS an invalid markdown frontmatter block (not valid YAML)", async () => {
    await fs.writeFile(path.join(dir, "content", "bad-fm.md"), "---\ntitle: [unterminated\n---\n\nBody.", "utf8");
    const report = await validateContent(dir);
    expect(report.ok).toBe(false);
    expect(report.errors.map((e) => e.message).join(" ")).toMatch(/invalid frontmatter/);
    expect(report.errors[0]!.path).toBe("content/bad-fm.md");
  });

  it("an empty (or missing) content/ is a vacuous PASS (a fresh repo validates clean)", async () => {
    const report = await validateContent(dir);
    expect(report.ok).toBe(true);
    expect(report.checked).toBe(0);
  });
});
