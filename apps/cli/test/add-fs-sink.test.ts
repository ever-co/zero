/**
 * E-F5 — `0 add <skill>` drives @ever-zero/catalog's `installSkill` through the REAL node:fs sink.
 *
 * The catalog's own install.test.ts proves `installSkill` with an in-memory sink; this proves the
 * apps/cli edge (`nodeSkillSink`) actually writes a catalogued skill to DISK — `.ever/skills/<name>/
 * SKILL.md` with validated level-1 front-matter — and is idempotent on re-install.
 */

import { describe, it, expect, afterEach } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { installSkill } from "@ever-zero/catalog";
import { nodeSkillSink } from "../src/commands/add.js";

const tmpDirs: string[] = [];
async function tmp(): Promise<string> {
  const d = await fs.mkdtemp(path.join(os.tmpdir(), "ever-add-fs-"));
  tmpDirs.push(d);
  return d;
}
afterEach(async () => {
  while (tmpDirs.length) await fs.rm(tmpDirs.pop()!, { recursive: true, force: true });
});

describe("E-F5 · 0 add <skill> → real node:fs SkillFileSink", () => {
  it("writes .ever/skills/<name>/SKILL.md to DISK with validated level-1 front-matter", async () => {
    const cwd = await tmp();
    const result = await installSkill("query-postgres", nodeSkillSink(cwd));

    expect(result.name).toBe("query-postgres");
    const skillMd = path.resolve(cwd, ".ever", "skills", "query-postgres", "SKILL.md");
    // The file is actually on disk (not just an in-memory write).
    await expect(fs.access(skillMd)).resolves.toBeUndefined();
    const body = await fs.readFile(skillMd, "utf8");
    // Level-1 front-matter: a YAML block naming the skill.
    expect(body).toMatch(/^---/);
    expect(body).toMatch(/name:\s*query-postgres/);
    expect(result.path).toContain("query-postgres");
  });

  it("is idempotent — a second install re-resolves the same skill on disk without error", async () => {
    const cwd = await tmp();
    const first = await installSkill("query-postgres", nodeSkillSink(cwd));
    const second = await installSkill("query-postgres", nodeSkillSink(cwd));
    expect(second.name).toBe(first.name);
    expect(second.path).toBe(first.path);
    const skillMd = path.resolve(cwd, ".ever", "skills", "query-postgres", "SKILL.md");
    await expect(fs.access(skillMd)).resolves.toBeUndefined();
  });
});
