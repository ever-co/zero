/**
 * `0 validate` now runs a REAL schema validation (audit Tier-2: validate only checked the repo shape;
 * the full schema check was deferred to M4). These tests assert REAL rejection of bad input:
 *   - the ever.yml schema REJECTS a non-array `plugins:`, a non-string env reference, an unknown
 *     `link:` key, and a non-mapping top level;
 *   - the journal-entry schema REJECTS an entry missing its `index`/`verb`, and a malformed JSON file;
 *   - a VALID repo reports no schema errors;
 *   - validate stays READ-ONLY (`mutated: false`) throughout.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { validateEverYml, validateJournalEntry } from "../../src/ever-yml-schema.js";
import { RepoMemoryOps, detectContradictions } from "../../src/memory-ops.js";
import type { JournalEntry } from "../../src/contracts.js";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";

/** Build a minimal well-formed journal entry. */
function entry(index: number, verb: string, intent: string): JournalEntry {
  return { index, verb, intent, at: "2026-01-01T00:00:00Z" };
}

/** Write a numbered journal entry file into the repo. */
async function writeEntry(dir: string, file: string, body: unknown): Promise<void> {
  const journal = path.join(dir, ".ever", "journal");
  await fs.mkdir(journal, { recursive: true });
  await fs.writeFile(path.join(journal, file), JSON.stringify(body), "utf8");
}

describe("validateEverYml — the schema rejects bad input", () => {
  it("accepts a well-formed config", () => {
    expect(validateEverYml({ plugins: ["@ever-zero/plugin-ui"], env: { TOKEN: "@vercel/blob" } })).toEqual([]);
    expect(validateEverYml({})).toEqual([]);
  });

  it("REJECTS a non-array plugins:", () => {
    const errs = validateEverYml({ plugins: "not-an-array" });
    expect(errs.length).toBeGreaterThan(0);
    expect(errs.join(" ")).toMatch(/plugins.*array/i);
  });

  it("REJECTS a non-string env reference (Principle 9: env is a flat name map)", () => {
    const errs = validateEverYml({ env: { TOKEN: { literal: "sk_live_xxx" } } });
    expect(errs.length).toBeGreaterThan(0);
    expect(errs.join(" ")).toMatch(/env\/TOKEN/);
  });

  it("REJECTS an unknown link: key", () => {
    const errs = validateEverYml({ link: { project: "p", bogus: 1 } });
    expect(errs.length).toBeGreaterThan(0);
  });

  it("REJECTS a malformed schedule entry (missing command)", () => {
    const errs = validateEverYml({ schedule: [{ cadence: "daily" }] });
    expect(errs.length).toBeGreaterThan(0);
  });
});

describe("validateJournalEntry — the schema rejects bad entries", () => {
  it("accepts a well-formed entry", () => {
    expect(
      validateJournalEntry({ index: 0, verb: "fact", intent: "x", at: "2026-01-01T00:00:00Z" }, 0),
    ).toEqual([]);
  });

  it("REJECTS an entry missing its index", () => {
    const errs = validateJournalEntry({ verb: "fact", intent: "x", at: "t" }, 0);
    expect(errs.join(" ")).toMatch(/index/);
  });

  it("REJECTS an entry with an empty verb", () => {
    const errs = validateJournalEntry({ index: 0, verb: "", intent: "x", at: "t" }, 0);
    expect(errs.length).toBeGreaterThan(0);
  });
});

describe("RepoMemoryOps.validate — REAL schema validation, read-only (FR-026)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("a valid repo reports NO schema errors and is read-only", async () => {
    await makeEverRepo(dir, "plugins:\n  - '@ever-zero/plugin-ui'\n");
    const before = (await fs.readdir(path.join(dir, ".ever"))).sort();
    const report = await new RepoMemoryOps(dir).validate();
    expect(report.schemaErrors).toEqual([]);
    expect(report.mutated).toBe(false);
    const after = (await fs.readdir(path.join(dir, ".ever"))).sort();
    expect(after).toEqual(before); // nothing written.
  });

  it("REJECTS an ever.yml whose plugins: is not an array (schema error)", async () => {
    await makeEverRepo(dir, "plugins: not-an-array\n");
    const report = await new RepoMemoryOps(dir).validate();
    expect(report.schemaErrors.length).toBeGreaterThan(0);
    expect(report.schemaErrors.join(" ")).toMatch(/plugins.*array/i);
    expect(report.mutated).toBe(false);
  });

  it("REJECTS malformed YAML as a schema error", async () => {
    await fs.mkdir(path.join(dir, ".ever", "journal"), { recursive: true });
    await fs.writeFile(path.join(dir, "ever.yml"), "plugins: [\n  - unterminated\n", "utf8");
    const report = await new RepoMemoryOps(dir).validate();
    expect(report.schemaErrors.join(" ")).toMatch(/not valid YAML|array/i);
  });

  it("REJECTS a malformed journal entry (missing index) as a schema error", async () => {
    await makeEverRepo(dir);
    const journal = path.join(dir, ".ever", "journal");
    await fs.mkdir(journal, { recursive: true });
    // an entry missing its `index` — the schema must catch it (the store's list() would skip it).
    await fs.writeFile(
      path.join(journal, "0000-bad.json"),
      JSON.stringify({ verb: "fact", intent: "x", at: "t" }),
      "utf8",
    );
    const report = await new RepoMemoryOps(dir).validate();
    expect(report.schemaErrors.join(" ")).toMatch(/journal\[0\].*index/);
    expect(report.mutated).toBe(false);
  });

  it("REJECTS a non-JSON journal file as a schema error", async () => {
    await makeEverRepo(dir);
    const journal = path.join(dir, ".ever", "journal");
    await fs.mkdir(journal, { recursive: true });
    await fs.writeFile(path.join(journal, "0000-broken.json"), "{ not json", "utf8");
    const report = await new RepoMemoryOps(dir).validate();
    expect(report.schemaErrors.join(" ")).toMatch(/not valid JSON/);
  });
});

describe("detectContradictions — content-vs-schema contradiction detection (pure, creds-free, #9)", () => {
  it("flags a DUPLICATE journal index (ordinals must be unique)", () => {
    const out = detectContradictions(null, [entry(0, "fact", "a"), entry(0, "fact", "b")]);
    expect(out.join(" ")).toMatch(/duplicate index 0/);
  });

  it("flags a forget/correct of an intent that was NEVER taught (no prior fact)", () => {
    const out = detectContradictions(null, [
      entry(0, "fact", "blue is the brand color"),
      entry(1, "forget", "we ship on fridays"), // never fact-recorded → contradiction.
    ]);
    expect(out.length).toBe(1);
    expect(out[0]).toMatch(/retracts\/amends an intent that was never taught/);
  });

  it("does NOT flag a forget/correct of an intent that WAS taught earlier", () => {
    const out = detectContradictions(null, [
      entry(0, "fact", "we ship on fridays"),
      entry(1, "correct", "we ship on fridays"), // amends a prior fact → consistent.
    ]);
    expect(out).toEqual([]);
  });

  it("flags an env NAME bound to TWO DIFFERENT references (top-level vs env scope)", () => {
    const out = detectContradictions(
      { env: { TOKEN: "@a" }, environments: { production: { env: { TOKEN: "@b" } } } },
      [],
    );
    expect(out.length).toBe(1);
    expect(out[0]).toMatch(/TOKEN.*two different references/);
  });

  it("does NOT flag the SAME reference repeated across scopes (a consistent re-declaration)", () => {
    const out = detectContradictions(
      { env: { TOKEN: "@a" }, environments: { production: { env: { TOKEN: "@a" } } } },
      [],
    );
    expect(out).toEqual([]);
  });

  it("does NOT flag a per-branch override (branches re-point intentionally)", () => {
    const out = detectContradictions(
      { env: { FLAG: "@a" }, environments: { branches: { "feat/*": { env: { FLAG: "@b" } } } } },
      [],
    );
    expect(out).toEqual([]);
  });

  it("flags a link.target naming a deploy plugin NOT present in plugins:", () => {
    const out = detectContradictions(
      { plugins: ["@ever-zero/plugin-ui"], link: { project: "p", target: "deploy-vercel" } },
      [],
    );
    expect(out.length).toBe(1);
    expect(out[0]).toMatch(/link\.target "deploy-vercel" names a deploy plugin not present/);
  });

  it("does NOT flag a link.target that IS installed", () => {
    const out = detectContradictions(
      { plugins: ["deploy-vercel"], link: { project: "p", target: "deploy-vercel" } },
      [],
    );
    expect(out).toEqual([]);
  });

  it("a self-consistent repo yields NO contradictions", () => {
    const out = detectContradictions(
      { plugins: ["deploy-vercel"], env: { A: "@a" }, link: { target: "deploy-vercel" } },
      [entry(0, "fact", "x"), entry(1, "correct", "x")],
    );
    expect(out).toEqual([]);
  });
});

describe("RepoMemoryOps.validate — surfaces contradictions on the well-formed data, read-only (#9)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("reports an env-reference contradiction from ever.yml content (read-only)", async () => {
    await makeEverRepo(
      dir,
      ["env:", "  TOKEN: '@a'", "environments:", "  production:", "    env:", "      TOKEN: '@b'", ""].join("\n"),
    );
    const report = await new RepoMemoryOps(dir).validate();
    expect(report.schemaErrors).toEqual([]); // individually well-shaped.
    expect(report.contradictions.join(" ")).toMatch(/TOKEN.*two different references/);
    expect(report.mutated).toBe(false);
  });

  it("reports a journal contradiction (forget with no prior fact) over the well-formed entries", async () => {
    await makeEverRepo(dir);
    await writeEntry(dir, "0000-x.json", { index: 0, verb: "forget", intent: "unseen", at: "t" });
    const report = await new RepoMemoryOps(dir).validate();
    expect(report.schemaErrors).toEqual([]);
    expect(report.contradictions.join(" ")).toMatch(/never taught/);
    expect(report.mutated).toBe(false);
  });

  it("a self-consistent repo reports NO contradictions", async () => {
    await makeEverRepo(dir, "plugins:\n  - '@ever-zero/plugin-ui'\n");
    await writeEntry(dir, "0000-a.json", { index: 0, verb: "fact", intent: "a", at: "t" });
    await writeEntry(dir, "0001-a.json", { index: 1, verb: "correct", intent: "a", at: "t" });
    const report = await new RepoMemoryOps(dir).validate();
    expect(report.schemaErrors).toEqual([]);
    expect(report.contradictions).toEqual([]);
  });

  it("does NOT run contradiction checks on a SCHEMA-INVALID doc (floor first)", async () => {
    // plugins: is not an array → a schema error; the content pass is skipped so we don't double-report
    // on data we already know is malformed (the well-formed-only invariant).
    await makeEverRepo(dir, "plugins: not-an-array\n");
    const report = await new RepoMemoryOps(dir).validate();
    expect(report.schemaErrors.length).toBeGreaterThan(0);
    expect(report.contradictions).toEqual([]);
  });
});
