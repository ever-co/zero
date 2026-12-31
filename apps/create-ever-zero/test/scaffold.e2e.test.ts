/**
 * create-ever-zero — e2e + invariant tests (§65.3 `create-ever-zero → e2e`).
 *
 * Exercises the three things this feature must guarantee:
 *   1. scaffold produces a committed `ever.yml` + `.ever/` skeleton (FR-001/FR-003, AS-1/AS-7);
 *   2. the output contains ZERO application code (FR-004, NFR-001) — the constitutional invariant;
 *   3. in-place init is byte-for-byte non-destructive to a host app (FR-014, NFR-004).
 *
 * The Git seam is injected as an in-memory fake so the suite needs no isomorphic-git and asserts
 * "no new repository" deterministically (FR-015).
 */

import { mkdtemp, mkdir, writeFile, readFile, readdir, stat, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { createHash } from "node:crypto";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

import { runScaffolder } from "../src/scaffolder.js";
import { initInPlace } from "../src/onramp/index.js";
import { classifyDirectory, detectApp, autodiscover } from "../src/onramp/index.js";
import type { CommitCapableGitProvider, CommitRequest } from "../src/git/provider.js";

/** An in-memory Git provider: records commits, never touches a real repo or a remote. */
function fakeGit(): CommitCapableGitProvider & { commits: CommitRequest[] } {
  const commits: CommitRequest[] = [];
  return {
    commits,
    async init() {},
    async isRepo() {
      return false;
    },
    async commit(req) {
      commits.push(req);
      return "0".repeat(40);
    },
    async remotes() {
      return []; // no remote → "no new repository" (FR-015)
    },
  };
}

/** Recursively list files (repo-relative, POSIX) under `root`, skipping `.git`. */
async function listFiles(root: string, base = root): Promise<string[]> {
  const out: string[] = [];
  for (const name of await readdir(root)) {
    if (name === ".git") continue;
    const full = join(root, name);
    if ((await stat(full)).isDirectory()) {
      out.push(...(await listFiles(full, base)));
    } else {
      out.push(relative(base, full).split(sep).join("/"));
    }
  }
  return out.sort();
}

async function sha(path: string): Promise<string> {
  return createHash("sha256").update(await readFile(path)).digest("hex");
}

let workdir: string;

beforeEach(async () => {
  workdir = await mkdtemp(join(tmpdir(), "create-ever-zero-"));
});

afterEach(async () => {
  await rm(workdir, { recursive: true, force: true });
});

describe("create-only onboarding (FR-033)", () => {
  it("reports an existing seed file before creating Git metadata or project files", async () => {
    const git = fakeGit();
    const init = vi.spyOn(git, "init");
    await mkdir(join(workdir, "about"));
    const existing = join(workdir, "about", "index.md");
    await writeFile(existing, "# Our story");

    await expect(runScaffolder({
      inputs: {
        name: "acme", seed: { kind: "prompt", intent: "New story" },
        gitHost: "generic", modelServing: "hosted",
      },
      targetDir: workdir,
      git,
    })).rejects.toThrow(/Refusing to overwrite.*about[\\/]index\.md/i);

    expect(init).not.toHaveBeenCalled();
    expect(git.commits).toHaveLength(0);
    expect(await listFiles(workdir)).toEqual(["about/index.md"]);
    expect(await readFile(existing, "utf8")).toBe("# Our story");
  });

  it.each([".ever", ".ever/state.json", ".ever/kit"])(
    "leaves the app untouched when %s blocks in-place init",
    async (path) => {
      const git = fakeGit();
      const init = vi.spyOn(git, "init");
      if (path !== ".ever") await mkdir(join(workdir, ".ever"));
      await writeFile(join(workdir, path), "keep");

      await expect(initInPlace(workdir, { git })).rejects.toThrow(/\.ever/);
      expect(init).not.toHaveBeenCalled();
      expect(git.commits).toHaveLength(0);
      expect(await listFiles(workdir)).toEqual([path]);
      expect(await readFile(join(workdir, path), "utf8")).toBe("keep");
    },
  );

  it("preserves a file created between the plan check and the write", async () => {
    const git = fakeGit();
    const config = join(workdir, "ever.yml");
    git.init = async () => { await writeFile(config, "already created"); };

    await expect(initInPlace(workdir, { git })).rejects.toThrow(/ever\.yml/);
    expect(await readFile(config, "utf8")).toBe("already created");
    expect(git.commits).toHaveLength(0);
  });
});

describe("scaffold (npx create-ever-zero)", () => {
  it("creates a committed ever.yml + .ever/ skeleton with zero app code", async () => {
    const git = fakeGit();
    const target = join(workdir, "acme");
    const lines: string[] = [];

    const result = await runScaffolder({
      inputs: {
        name: "acme",
        seed: { kind: "blank" },
        gitHost: "github",
        modelServing: "hosted",
      },
      targetDir: target,
      git,
      log: (l) => lines.push(l),
    });

    expect(result.committed).toBe(true);
    expect(result.configPath).toBe(join(target, "ever.yml"));
    expect(git.commits).toHaveLength(1);
    expect(lines[0]).toContain("ever.yml + .ever/");

    const files = await listFiles(target);
    expect(files).toContain("ever.yml");
    expect(files).toContain(".ever/instructions.md");
    expect(files).toContain(".ever/state.json");
    expect(files).toContain(".ever/kit/README.md");
    expect(files).toContain(".ever/journal/README.md");
    expect(files).toContain(".ever/evals/README.md");

    // FR-004 / NFR-001: zero application code. No src/, components, styles, or *.config.ts.
    for (const f of files) {
      expect(f).not.toMatch(/(^|\/)src\//);
      expect(f).not.toMatch(/\.(tsx?|jsx?|css|scss)$/);
      expect(f).not.toMatch(/\.config\.(ts|js|mjs|cjs)$/);
    }
    // FR-018: the root config is ever.yml, never ever.config.ts.
    expect(files).not.toContain("ever.config.ts");

    const yaml = await readFile(join(target, "ever.yml"), "utf8");
    expect(yaml).toMatch(/name:\s*acme/);
    expect(yaml).toMatch(/git:\s*github/);
    expect(yaml).not.toMatch(/(api[_-]?key|password|secret)\s*:/i); // NFR-003
  });

  it("grounds the repo in a docs folder when seed = docs (FR-005)", async () => {
    const git = fakeGit();
    const docs = join(workdir, "src-docs");
    await mkdir(docs, { recursive: true });
    await writeFile(join(docs, "intro.md"), "# Intro\nHello world.\n");

    const target = join(workdir, "withdocs");
    await runScaffolder({
      inputs: { name: "withdocs", seed: { kind: "docs", folder: docs }, gitHost: "github", modelServing: "hosted" },
      targetDir: target,
      git,
      log: () => {},
    });

    const files = await listFiles(target);
    expect(files).toContain("docs/intro.md");
  });
});

describe("initInPlace (0 init / detected-app choice a)", () => {
  it("adds only .ever/ + ever.yml and leaves the host app byte-for-byte (FR-014, NFR-004)", async () => {
    // A fake Next.js host app.
    const app = join(workdir, "app");
    await mkdir(join(app, "app"), { recursive: true });
    await writeFile(join(app, "next.config.mjs"), "export default {};\n");
    await writeFile(
      join(app, "package.json"),
      JSON.stringify({ name: "host", dependencies: { next: "^14.0.0" } }, null, 2),
    );
    await writeFile(join(app, "app", "page.tsx"), "export default function Page() { return null; }\n");

    // Snapshot every pre-existing file.
    const before = await listFiles(app);
    const beforeHashes = new Map<string, string>();
    for (const f of before) beforeHashes.set(f, await sha(join(app, f)));

    const git = fakeGit();
    const result = await initInPlace(app, { git });

    // Only the two new paths were added.
    const added = (await listFiles(app)).filter((f) => !before.includes(f));
    expect(added).toContain("ever.yml");
    expect(added.some((f) => f.startsWith(".ever/"))).toBe(true);

    // Every pre-existing file is unchanged.
    for (const f of before) {
      expect(await sha(join(app, f))).toBe(beforeHashes.get(f));
    }

    // No new repository / remote (FR-015).
    expect(await git.remotes(app)).toEqual([]);
    expect(result.committed).toBe(true);
  });
});

describe("classification + detection (the bare-0 branch decision)", () => {
  it("classifies an empty dir as 'empty'", async () => {
    const empty = join(workdir, "empty");
    await mkdir(empty, { recursive: true });
    const c = await classifyDirectory(empty);
    expect(c.kind).toBe("empty");
  });

  it("detects a Next.js app and routes to 'detected-app'", async () => {
    const app = join(workdir, "next");
    await mkdir(app, { recursive: true });
    await writeFile(join(app, "next.config.mjs"), "export default {};\n");
    const det = await detectApp(app);
    expect(det.framework).toBe("nextjs");
    expect(det.signals.length).toBeGreaterThan(0);
    const c = await classifyDirectory(app);
    expect(c.kind).toBe("detected-app");
  });

  it("classifies a content dir and infers folder roles (FR-010/FR-022)", async () => {
    const site = join(workdir, "content");
    await mkdir(join(site, "jobs"), { recursive: true });
    await mkdir(join(site, "media"), { recursive: true });
    await writeFile(join(site, "jobs", "eng.md"), "---\ntitle: Eng\n---\nbody\n");
    await writeFile(join(site, "media", "logo.png"), "PNGDATA");

    const summary = await autodiscover(site);
    const byPath = Object.fromEntries(summary.folders.map((f) => [f.path, f]));
    expect(byPath["jobs"]?.use).toBe("collection");
    expect(byPath["jobs"]?.inferredFrom).toBe("front-matter-md");
    expect(byPath["media"]?.use).toBe("assets");

    const c = await classifyDirectory(site);
    expect(c.kind).toBe("has-content");
  });
});
