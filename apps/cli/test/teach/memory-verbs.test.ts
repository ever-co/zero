/**
 * `0 init` scaffolds `.ever/instructions.md` + journal in place; `0 memory <edit>` edits durable
 * guidance directly; `0 validate` is read-only (`mutated: false`) (T021, FR-024/-025/-026, NFR-008).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { RepoMemoryOps } from "../../src/memory-ops.js";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";

describe("named memory verbs (FR-024/-025/-026, NFR-008)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("init scaffolds .ever/instructions.md + the journal IN PLACE", async () => {
    const memory = new RepoMemoryOps(dir);
    const out = await memory.init();
    expect(out.instructions).toBe(".ever/instructions.md");
    expect(out.journal).toBe(".ever/journal/");
    await expect(fs.access(path.join(dir, ".ever", "instructions.md"))).resolves.toBeUndefined();
    await expect(fs.access(path.join(dir, ".ever", "journal"))).resolves.toBeUndefined();
  });

  it("init is idempotent — it does not clobber existing instructions", async () => {
    const memory = new RepoMemoryOps(dir);
    await memory.init();
    await fs.writeFile(path.join(dir, ".ever", "instructions.md"), "# Existing\n", "utf8");
    await memory.init();
    const content = await fs.readFile(path.join(dir, ".ever", "instructions.md"), "utf8");
    expect(content).toBe("# Existing\n");
  });

  it("memory <edit> appends to the durable guidance file directly (the escape hatch)", async () => {
    const memory = new RepoMemoryOps(dir);
    await memory.init();
    await memory.memory("Always use British spelling.");
    const content = await fs.readFile(path.join(dir, ".ever", "instructions.md"), "utf8");
    expect(content).toContain("Always use British spelling.");
  });

  it("validate is READ-ONLY (mutated:false) and never mutates the repo (FR-026)", async () => {
    await makeEverRepo(dir);
    const memory = new RepoMemoryOps(dir);
    const before = (await fs.readdir(path.join(dir, ".ever"))).sort();
    const report = await memory.validate();
    expect(report.mutated).toBe(false);
    const after = (await fs.readdir(path.join(dir, ".ever"))).sort();
    expect(after).toEqual(before); // nothing changed.
  });

  it("validate reports a missing ever.yml as a schema error", async () => {
    const memory = new RepoMemoryOps(dir); // no ever.yml in this tmp dir.
    const report = await memory.validate();
    expect(report.schemaErrors).toContain("ever.yml is missing");
    expect(report.mutated).toBe(false);
  });
});
