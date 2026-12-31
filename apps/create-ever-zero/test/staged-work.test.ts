import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import git from "isomorphic-git";
import { initInPlace } from "../src/onramp/index.js";
import { IsomorphicGitProvider } from "../src/git/provider.js";

const author = { name: "Test", email: "test@example.com" };
const filepath = "docs/notes.md";
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "zero-index-"));
  await git.init({ fs, dir, defaultBranch: "main" });
  await mkdir(join(dir, "docs"));
  await writeFile(join(dir, filepath), "original");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

async function baseline() {
  await git.add({ fs, dir, filepath });
  return git.commit({ fs, dir, author, message: "baseline" });
}

describe("setup only commits project files", () => {
  it.each(["addition", "edit", "deletion"])("refuses a staged %s before writing files", async (kind) => {
    const head = kind === "addition" ? undefined : await baseline();
    if (kind === "deletion") {
      await git.remove({ fs, dir, filepath });
    } else {
      await writeFile(join(dir, filepath), "staged");
      await git.add({ fs, dir, filepath });
    }
    await writeFile(join(dir, filepath), "unstaged");
    const index = await readFile(join(dir, ".git", "index"));

    await expect(initInPlace(dir)).rejects.toThrow(/staged changes/);
    expect((await readdir(dir)).sort()).toEqual([".git", "docs"]);
    expect(await readFile(join(dir, filepath), "utf8")).toBe("unstaged");
    expect(await readFile(join(dir, ".git", "index"))).toEqual(index);
    if (head) expect(await git.resolveRef({ fs, dir, ref: "HEAD" })).toBe(head);
    else expect(await git.listBranches({ fs, dir })).toEqual([]);
  });

  it("keeps unstaged edits and untracked files out of the setup commit", async () => {
    const head = await baseline();
    await writeFile(join(dir, filepath), "unstaged");
    await writeFile(join(dir, "draft.md"), "untracked");

    await initInPlace(dir);
    const oid = await git.resolveRef({ fs, dir, ref: "HEAD" });
    expect((await git.readCommit({ fs, dir, oid })).commit.parent).toEqual([head]);
    expect(await git.listFiles({ fs, dir, ref: oid })).not.toContain("draft.md");
    const { blob } = await git.readBlob({ fs, dir, oid, filepath });
    expect(new TextDecoder().decode(blob)).toBe("original");
    expect(await readFile(join(dir, filepath), "utf8")).toBe("unstaged");
  });

  it("checks again if another change was staged after init", async () => {
    const provider = new IsomorphicGitProvider();
    await provider.init(dir);
    await git.add({ fs, dir, filepath });
    await writeFile(join(dir, "ever.yml"), "name: example\n");
    const request = { dir, author, add: ["ever.yml"], message: "setup" };
    await expect(provider.commit(request)).rejects.toThrow(/staged changes/);
    expect(await git.listFiles({ fs, dir })).toEqual([filepath]);
  });
});
