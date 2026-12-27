/**
 * console-surface branch-coverage closure: the read-content tool's read-one-file
 * + nested-dir recursion + path-escape guard arms, and the edit-guidance tool's no-text rejection arms —
 * driven directly against the REAL built-in tools (creds-free, a tmp data repo; no model, no host).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { readContentTool, editGuidanceTool, GUIDANCE_PATH } from "../../src/console/console-surface.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";

let dir: string;
beforeEach(async () => {
  dir = await makeTmpDir("ever-cli-surface-");
});
afterEach(async () => {
  await rmTmpDir(dir);
});

describe("readContentTool — read one file + nested dir recursion + path-escape guard", () => {
  it("LISTS content files recursively (the isDirectory recursion arm)", async () => {
    await fs.mkdir(path.join(dir, "content", "blog"), { recursive: true });
    await fs.writeFile(path.join(dir, "content", "index.md"), "# Home", "utf8");
    await fs.writeFile(path.join(dir, "content", "blog", "post.md"), "# Post", "utf8");
    const tool = readContentTool(dir);
    const out = (await tool.invoke({})) as { files: string[] };
    // The nested `content/blog/post.md` was reached via the recursive isDirectory branch.
    expect(out.files).toEqual(expect.arrayContaining(["content/index.md", "content/blog/post.md"]));
  });

  it("READS one named file (the args.file branch)", async () => {
    await fs.mkdir(path.join(dir, "content"), { recursive: true });
    await fs.writeFile(path.join(dir, "content", "about.md"), "# About\nhello", "utf8");
    const tool = readContentTool(dir);
    const out = (await tool.invoke({ file: "content/about.md" })) as { file: string; content: string };
    expect(out.file).toBe("content/about.md");
    expect(out.content).toContain("hello");
  });

  it("REFUSES a path that escapes the repo (the defense-in-depth not-inside guard)", async () => {
    const tool = readContentTool(dir);
    await expect(tool.invoke({ file: "../../etc/passwd" })).rejects.toThrow(/refusing to read outside the repo/i);
  });
});

describe("editGuidanceTool — no-text rejection arms", () => {
  it("previewEdit returns undefined when no text is supplied (the !args.text arm)", () => {
    const tool = editGuidanceTool(dir);
    expect(tool.previewEdit!({ text: "" })).toBeUndefined();
  });

  it("invoke THROWS when no text is supplied (the !args.text arm)", async () => {
    const tool = editGuidanceTool(dir);
    await expect(tool.invoke({ text: "" })).rejects.toThrow(/`text` is required/i);
  });

  it("invoke appends the guidance line when text is supplied (the happy path, for contrast)", async () => {
    const tool = editGuidanceTool(dir);
    const out = await tool.invoke({ text: "prefer a warm tone" });
    expect(out.edit.path).toBe(GUIDANCE_PATH);
    const written = await fs.readFile(path.join(dir, ".ever", "instructions.md"), "utf8");
    expect(written).toContain("prefer a warm tone");
  });
});
