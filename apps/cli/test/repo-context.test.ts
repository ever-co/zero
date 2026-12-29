/**
 * resolveRepoContext + decideBareBranch — the cheap, NO-MODEL filesystem gate that decides the
 * bare-`0` branch (data-model §1; FR-003/FR-004; acceptance scenarios 2 & 3).
 *
 * Real FS in a tmp dir; no model call, no network. The branch decision MUST be a filesystem gate.
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveRepoContext } from "../src/repo-context.js";
import { decideBareBranch } from "../src/dispatch.js";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "./fakes.js";

describe("resolveRepoContext — the two-register FS gate (FR-003/FR-004)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("classifies an empty directory as `empty` → scaffold", async () => {
    const repo = await resolveRepoContext(dir);
    expect(repo.dirState).toBe("empty");
    expect(repo.isEverRepo).toBe(false);
    expect(decideBareBranch(repo).kind).toBe("scaffold");
  });

  it("ignores .git / .DS_Store when deciding emptiness", async () => {
    await fs.mkdir(path.join(dir, ".git"), { recursive: true });
    await fs.writeFile(path.join(dir, ".DS_Store"), "x", "utf8");
    const repo = await resolveRepoContext(dir);
    expect(repo.dirState).toBe("empty");
  });

  it("classifies a directory with arbitrary content as `has-content` → autodiscover", async () => {
    await fs.writeFile(path.join(dir, "README.md"), "# hi\n", "utf8");
    const repo = await resolveRepoContext(dir);
    expect(repo.dirState).toBe("has-content");
    expect(decideBareBranch(repo).kind).toBe("autodiscover");
  });

  it("detects a Next app by next.config.* → `detected-app` (next) → offer-init", async () => {
    await fs.writeFile(path.join(dir, "next.config.mjs"), "export default {}\n", "utf8");
    const repo = await resolveRepoContext(dir);
    expect(repo.dirState).toBe("detected-app");
    expect(repo.detectedApp).toBe("next");
    expect(decideBareBranch(repo).kind).toBe("offer-init");
  });

  it.each(["next.config", "next.config.cjs", "next.config.cts", "next.config.mts", "next.config.json"])(
    "uses the shared detector for %s alongside existing docs",
    async (name) => {
      await fs.mkdir(path.join(dir, "docs"));
      await fs.writeFile(path.join(dir, name), "throw new Error('must never run')");
      const repo = await resolveRepoContext(dir);
      expect(repo.detectedApp).toBe("next");
      expect(decideBareBranch(repo).kind).toBe("offer-init");
    },
  );

  it("recognizes Astro from peer dependencies without loading the host app", async () => {
    await fs.writeFile(path.join(dir, "package.json"), JSON.stringify({ peerDependencies: { astro: "*" } }));
    expect((await resolveRepoContext(dir)).detectedApp).toBe("astro");
  });

  it("leaves a disabled config with malformed package metadata on the content path", async () => {
    await fs.writeFile(path.join(dir, "next.config.backup"), "");
    await fs.writeFile(path.join(dir, "package.json"), "null");
    expect((await resolveRepoContext(dir)).dirState).toBe("has-content");
  });

  it("detects an Astro app by an astro dependency in package.json", async () => {
    await fs.writeFile(
      path.join(dir, "package.json"),
      JSON.stringify({ dependencies: { astro: "^4.0.0" } }),
      "utf8",
    );
    const repo = await resolveRepoContext(dir);
    expect(repo.dirState).toBe("detected-app");
    expect(repo.detectedApp).toBe("astro");
  });

  it("classifies an ever.yml + .ever/ directory as `ever-repo` → console", async () => {
    await makeEverRepo(dir);
    const repo = await resolveRepoContext(dir);
    expect(repo.isEverRepo).toBe(true);
    expect(repo.dirState).toBe("ever-repo");
    expect(repo.everYmlPath).toBe(path.join(dir, "ever.yml"));
    expect(repo.everDir).toBe(path.join(dir, ".ever"));
    expect(decideBareBranch(repo).kind).toBe("console");
  });

  it("does NOT treat a lone ever.yml (no .ever/) as an Ever Zero repo", async () => {
    await fs.writeFile(path.join(dir, "ever.yml"), "plugins: []\n", "utf8");
    const repo = await resolveRepoContext(dir);
    expect(repo.isEverRepo).toBe(false);
    // an ever.yml IS content, so the dir is has-content, not empty.
    expect(repo.dirState).toBe("has-content");
  });

  it("prefers the ever-repo branch even when an app framework is also present", async () => {
    await makeEverRepo(dir);
    await fs.writeFile(path.join(dir, "next.config.js"), "module.exports = {}\n", "utf8");
    const repo = await resolveRepoContext(dir);
    // ever-repo is decided first; detectedApp is not scanned once isEverRepo is true.
    expect(repo.dirState).toBe("ever-repo");
    expect(repo.detectedApp).toBeNull();
  });
});

describe("decideBareBranch — exhaustive mapping", () => {
  const base = {
    cwd: "/x",
    isEverRepo: false,
    detectedApp: null,
    everYmlPath: null,
    everDir: null,
  } as const;

  it("maps each DirState to its branch kind", () => {
    expect(decideBareBranch({ ...base, dirState: "ever-repo" }).kind).toBe("console");
    expect(decideBareBranch({ ...base, dirState: "empty" }).kind).toBe("scaffold");
    expect(decideBareBranch({ ...base, dirState: "has-content" }).kind).toBe("autodiscover");
    expect(decideBareBranch({ ...base, dirState: "detected-app" }).kind).toBe("offer-init");
  });

  it("carries the repo context through on the branch", () => {
    const repo = { ...base, dirState: "empty" as const };
    expect(decideBareBranch(repo).repo).toBe(repo);
  });
});
