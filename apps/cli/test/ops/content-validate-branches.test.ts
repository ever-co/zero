/**
 * Coverage-guided unit suite for `content-ops.validateContent` — the read-only schema check
 * `0 content validate` runs — driving the format branches the existing `content.test.ts` does not reach
 * (it covers malformed JSON + invalid markdown frontmatter + the well-formed/empty passes). These pin
 * the as-built behavior of:
 *
 *   - the YAML branch: a `.yaml`/`.yml` record that does not PARSE → a `not valid YAML` schema error;
 *     a well-formed YAML record → no error;
 *   - the CSV branch: a `.csv` with no header row (empty file) → an `empty CSV (no header row)` error;
 *     a `.csv` WITH a header row → no error;
 *   - aggregation: multiple malformed records across formats each contribute one error, the report is
 *     `ok: false`, and the check NEVER mutates the repo (`mutated: false`, Principle 5).
 *
 * REAL behavior, creds-free: a tmp working dir + local `node:fs` only — `validateContent` reads the
 * committed `content/` tree and reports, touching no DB and no network.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { validateContent } from "../../src/content-ops.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";

let dir: string;

beforeEach(async () => {
  dir = await makeTmpDir("ever-content-validate-");
  await fs.mkdir(path.join(dir, "content"), { recursive: true });
});

afterEach(async () => {
  await rmTmpDir(dir);
});

describe("validateContent — YAML record branch", () => {
  it("REJECTS a .yaml record that is not valid YAML", async () => {
    // A mapping value that opens a flow sequence and never closes it → a YAML parse error.
    await fs.writeFile(path.join(dir, "content", "broken.yaml"), "title: [unterminated\nkey: : :", "utf8");
    const before = (await fs.readdir(path.join(dir, "content"))).sort();

    const report = await validateContent(dir);

    expect(report.ok).toBe(false);
    const err = report.errors.find((e) => e.path === "content/broken.yaml");
    expect(err).toBeDefined();
    expect(err!.message).toMatch(/not valid YAML/);
    // Read-only: nothing was written.
    expect(report.mutated).toBe(false);
    expect((await fs.readdir(path.join(dir, "content"))).sort()).toEqual(before);
  });

  it("PASSES a well-formed .yml record (the YAML branch with no parse error)", async () => {
    await fs.writeFile(path.join(dir, "content", "good.yml"), "title: Hello\ntags:\n  - a\n  - b\n", "utf8");
    const report = await validateContent(dir);
    expect(report.ok).toBe(true);
    expect(report.errors).toEqual([]);
    expect(report.checked).toBe(1);
  });
});

describe("validateContent — CSV record branch", () => {
  it("REJECTS a .csv with NO header row (an empty file)", async () => {
    await fs.writeFile(path.join(dir, "content", "empty.csv"), "", "utf8");
    const report = await validateContent(dir);
    expect(report.ok).toBe(false);
    const err = report.errors.find((e) => e.path === "content/empty.csv");
    expect(err).toBeDefined();
    expect(err!.message).toMatch(/empty CSV \(no header row\)/);
    expect(report.mutated).toBe(false);
  });

  it("PASSES a .csv that HAS a header row (the CSV branch with headers present)", async () => {
    await fs.writeFile(path.join(dir, "content", "rows.csv"), "name,role\nada,eng\ngrace,eng\n", "utf8");
    const report = await validateContent(dir);
    expect(report.ok).toBe(true);
    expect(report.errors).toEqual([]);
    expect(report.checked).toBe(1);
  });
});

describe("validateContent — multi-format aggregation", () => {
  it("collects one error per malformed record across YAML + JSON + CSV and stays read-only", async () => {
    await fs.writeFile(path.join(dir, "content", "bad.yaml"), "a: [1, 2", "utf8"); // bad YAML
    await fs.writeFile(path.join(dir, "content", "bad.json"), "{ nope", "utf8"); // bad JSON
    await fs.writeFile(path.join(dir, "content", "no-head.csv"), "", "utf8"); // empty CSV
    await fs.writeFile(path.join(dir, "content", "ok.md"), "---\ntitle: fine\n---\nbody", "utf8"); // valid

    const before = (await fs.readdir(path.join(dir, "content"))).sort();
    const report = await validateContent(dir);

    expect(report.ok).toBe(false);
    expect(report.checked).toBe(4);
    // Exactly the three malformed records are flagged; the valid markdown is not.
    const paths = report.errors.map((e) => e.path).sort();
    expect(paths).toEqual(["content/bad.json", "content/bad.yaml", "content/no-head.csv"]);
    expect(report.mutated).toBe(false);
    expect((await fs.readdir(path.join(dir, "content"))).sort()).toEqual(before);
  });
});
