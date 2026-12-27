/**
 * T010 (042-cli-agent-verbs, Phase B) — `0 new <skill>` scaffolds ONE blank Agent-Skills SKILL.md at
 * the 036-resolved skills location (default `.ever/skills/<id>/SKILL.md`) (FR-011/FR-012; Principle 1/5).
 *
 *   - writes ONLY the FACTS/MD skeleton (frontmatter name+description + an empty TODO body) — NEVER code;
 *   - validates the id (kebab-case, schema `^[a-z][a-z0-9-]*$`) ⇒ typed `invalid-id`;
 *   - refuses to OVERWRITE an existing skill ⇒ typed `skill-exists` (never clobbers);
 *   - appends one teaching-journal entry (the authoring-verb convention).
 *
 * Writes into a TEMP ever repo (creds-free, no network, no real model). Native-generic.
 */

import { describe, expect, it, afterEach } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { scaffoldBlankSkill } from "../../src/ops/agent-verbs.js";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";

let dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.map(rmTmpDir));
  dirs = [];
});

async function repo(): Promise<string> {
  const dir = await makeTmpDir("ever-new-");
  dirs.push(dir);
  await makeEverRepo(dir);
  return dir;
}

describe("0 new <skill> — scaffold one blank SKILL.md (T010, FR-011/FR-012)", () => {
  it("writes a blank SKILL.md at the resolved location (default .ever/skills/<id>/SKILL.md)", async () => {
    const cwd = await repo();
    const result = await scaffoldBlankSkill("triage", undefined, { cwd });
    expect(result.exitCode).toBe(0);
    const rel = path.join(".ever", "skills", "triage", "SKILL.md");
    expect(result.json!.path.replace(/\\/g, "/")).toContain("skills/triage/SKILL.md");
    const body = await fs.readFile(path.join(cwd, rel), "utf8");
    expect(body).toContain("name: triage");
    expect(body).toContain("description:");
  });

  it("writes ONLY the FACTS/MD skeleton — frontmatter + a TODO body, NEVER code", async () => {
    const cwd = await repo();
    await scaffoldBlankSkill("release-notes", undefined, { cwd });
    const body = await fs.readFile(
      path.join(cwd, ".ever", "skills", "release-notes", "SKILL.md"),
      "utf8",
    );
    // Frontmatter-delimited markdown, a TODO the author fills — and no code fences / imports.
    expect(body.startsWith("---")).toBe(true);
    expect(body.toUpperCase()).toContain("TODO");
    expect(body).not.toContain("```");
    expect(body).not.toMatch(/\bimport\b|\bexport\b|function\s*\(/);
  });

  it("seeds --title / --description into the frontmatter when provided", async () => {
    const cwd = await repo();
    await scaffoldBlankSkill("triage", { title: "Triage", description: "routes incoming reports" }, { cwd });
    const body = await fs.readFile(path.join(cwd, ".ever", "skills", "triage", "SKILL.md"), "utf8");
    expect(body).toContain("name: Triage");
    expect(body).toContain("routes incoming reports");
  });

  it("rejects an invalid id typed `invalid-id` and writes nothing", async () => {
    const cwd = await repo();
    const result = await scaffoldBlankSkill("Not Valid!", undefined, { cwd });
    expect(result.exitCode).not.toBe(0);
    expect((result.json as { code?: string }).code).toBe("invalid-id");
    await expect(fs.access(path.join(cwd, ".ever", "skills"))).rejects.toBeTruthy();
  });

  it("refuses to OVERWRITE an existing skill typed `skill-exists` (never clobbers)", async () => {
    const cwd = await repo();
    const first = await scaffoldBlankSkill("triage", { title: "Original" }, { cwd });
    expect(first.exitCode).toBe(0);
    const second = await scaffoldBlankSkill("triage", { title: "Clobber" }, { cwd });
    expect(second.exitCode).not.toBe(0);
    expect((second.json as { code?: string }).code).toBe("skill-exists");
    // The original content is untouched.
    const body = await fs.readFile(path.join(cwd, ".ever", "skills", "triage", "SKILL.md"), "utf8");
    expect(body).toContain("name: Original");
    expect(body).not.toContain("Clobber");
  });

  it("appends exactly one teaching-journal entry on a successful scaffold", async () => {
    const cwd = await repo();
    const result = await scaffoldBlankSkill("triage", undefined, { cwd });
    expect(result.json!.journaled).toBe(true);
    const journalDir = path.join(cwd, ".ever", "journal");
    const entries = (await fs.readdir(journalDir)).filter((f) => f.endsWith(".json"));
    expect(entries.length).toBe(1);
  });
});

describe("0 new — no-overwrite / reversibility guard (T034, FR-012, Principle 5/10)", () => {
  it("NEVER overwrites an AUTHORED SKILL.md — the author's bytes are preserved verbatim", async () => {
    const cwd = await repo();
    // An author has already written a real, hand-authored skill at the target location.
    const dir = path.join(cwd, ".ever", "skills", "triage");
    await fs.mkdir(dir, { recursive: true });
    const authored = "---\nname: triage\ndescription: hand authored by a human\n---\n\nReal author content — do not touch.\n";
    await fs.writeFile(path.join(dir, "SKILL.md"), authored, "utf8");

    const result = await scaffoldBlankSkill("triage", { title: "Clobber" }, { cwd });
    expect(result.exitCode).not.toBe(0);
    expect((result.json as { code?: string }).code).toBe("skill-exists");
    // Byte-for-byte unchanged — no partial write, no truncation.
    const after = await fs.readFile(path.join(dir, "SKILL.md"), "utf8");
    expect(after).toBe(authored);
  });

  it("writes ONLY a declarative skeleton — no journal/extra side-effect when the write is refused", async () => {
    const cwd = await repo();
    const dir = path.join(cwd, ".ever", "skills", "triage");
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, "SKILL.md"), "---\nname: triage\ndescription: x\n---\n", "utf8");

    await scaffoldBlankSkill("triage", undefined, { cwd });
    // The refused scaffold journals NOTHING (no side-effect on a no-op) — reversibility by inaction.
    const journalDir = path.join(cwd, ".ever", "journal");
    let entries: string[] = [];
    try {
      entries = (await fs.readdir(journalDir)).filter((f) => f.endsWith(".json"));
    } catch {
      entries = [];
    }
    expect(entries.length).toBe(0);
  });

  it("the only file the scaffold creates is the one SKILL.md (reversible: delete the folder)", async () => {
    const cwd = await repo();
    await scaffoldBlankSkill("triage", undefined, { cwd });
    const dir = path.join(cwd, ".ever", "skills", "triage");
    const created = await fs.readdir(dir);
    // Exactly one declarative artifact — no sidecar code/config the author did not ask for.
    expect(created).toEqual(["SKILL.md"]);
    // Reversibility: removing the scaffolded folder leaves no other trace under skills/.
    await fs.rm(dir, { recursive: true, force: true });
    const skillsRoot = path.join(cwd, ".ever", "skills");
    const remaining = await fs.readdir(skillsRoot);
    expect(remaining).toEqual([]);
  });
});
