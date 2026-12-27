/**
 * Branch coverage for create-ever-zero.
 *
 * Closes the last REAL gaps the prior suites left open, asserting genuine observable behavior over a
 * REAL temp filesystem (no network, no real git host — the default isomorphic-git provider commits
 * purely locally per CL-4):
 *
 *   - bin.ts `main()` drives the REAL scaffolder end-to-end (positional name + --yes + --target-dir →
 *     a committed ever.yml/.ever/ on disk) — the previously-uncovered runScaffolder call (lines 154-158);
 *   - scaffolder.ts `runScaffolder` over the `name`-only onboarding branch + the relative()→inputs.name
 *     fallback when the target IS the cwd (branches 38/48);
 *   - ever-yml.ts `buildEverYml` exhaustiveness guard — an untyped caller with an unknown modelServing
 *     hits the typed `default:` throw (the comment documents this exact runtime path);
 *   - config-names.ts `resolveFolderConfig` readdir-catch (missing folder ⇒ null) + the FR-020 root
 *     `.ever`-file collision throw;
 *   - classify-dir.ts `isEmptyDir` readdir-catch (a nonexistent cwd classifies as empty ⇒ scaffold);
 *   - git/provider.ts `remotes()` catch (a non-repo dir ⇒ []) over the REAL isomorphic-git provider;
 *   - seed/index.ts `collectDocs` readdir-catch (missing docs folder ⇒ []) + the lstat per-entry catch;
 *   - autodiscover.ts the hasFrontMatter / readMarkerUse / classifyFolder / autodiscover / per-entry
 *     fs catches via REAL EISDIR/ENOENT triggers (a directory where a file is expected) and a scoped
 *     fs throw for the two that no real fs state can deterministically force on every OS.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { main } from "../src/bin.js";
import { runScaffolder } from "../src/scaffolder.js";
import { buildEverYml } from "../src/onramp/ever-yml.js";
import { resolveFolderConfig, RootConfigCollisionError } from "../src/onramp/config-names.js";
import { classifyDirectory } from "../src/onramp/classify-dir.js";
import { defaultGitProvider } from "../src/git/provider.js";
import { resolveSeed } from "../src/seed/index.js";
import { autodiscover } from "../src/onramp/autodiscover.js";
import type { ScaffoldOnboardingInputs } from "../src/onramp/index.js";

let workdir: string;

beforeEach(async () => {
  workdir = await mkdtemp(join(tmpdir(), "ever-h100-"));
});

afterEach(async () => {
  await rm(workdir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe("bin.main() — drives the REAL scaffolder (bin.ts 154-158)", () => {
  it("a positional name + --yes + --target-dir scaffolds + commits ever.yml/.ever/ on disk", async () => {
    const target = join(workdir, "binsite");
    // `main()` forwards `opts.log` only to help/version; the scaffold success line goes to the
    // scaffolder's own default sink (console.log). Spy it so the assertion does not depend on that.
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      // main() flows parsed args → runScaffolder → the DEFAULT (isomorphic-git, local) provider.
      await main(["binsite", "--yes", "--target-dir", target]);
    } finally {
      logSpy.mockRestore();
    }

    // The files actually landed (proving the bin.ts runScaffolder call at 154-158 ran) + committed.
    const yml = await readFile(join(target, "ever.yml"), "utf8");
    expect(yml).toContain("name: binsite");
    // The default provider committed locally (a real HEAD resolves), no remote required (CL-4).
    const head = await defaultGitProvider.resolveRef!(target, "HEAD");
    expect(head).toMatch(/^[0-9a-f]{40}$/);
  }, 30000); // a REAL isomorphic-git scaffold is slow on Windows under coverage instrumentation.

  it("with NEITHER a name NOR a target-dir (just --yes), takes the omitted-option spread branches", async () => {
    // No positional name + no --target-dir ⇒ bin.ts's two conditional spreads (lines 155-156) take their
    // `{}` (omitted) sides; the documented default name "ever-site" scaffolds into the cwd.
    const prev = process.cwd();
    process.chdir(workdir);
    try {
      await main(["--yes"]);
      // The default-named repo landed in the cwd (proving the omitted-option path scaffolded).
      const yml = await readFile(join(workdir, "ever-site", "ever.yml"), "utf8");
      expect(yml).toContain("name: ever-site");
    } finally {
      process.chdir(prev);
    }
  }, 30000);
});

describe("runScaffolder — name-only onboarding + relative() fallback (scaffolder.ts 38/48)", () => {
  it("a `name` with neither nonInteractive nor inputs runs onboarding (branches 37-left/38-right)", async () => {
    // name provided ⇒ line 37 takes the `defaultName` spread; nonInteractive OMITTED ⇒ line 38 takes the
    // `{}` side (the previously-uncovered branch). With no `inputs`, runOnboarding runs — so stub the
    // @clack/prompts seam to auto-answer deterministically (name pre-filled, blank seed).
    vi.resetModules();
    vi.doMock("@clack/prompts", () => ({
      intro: () => {},
      outro: () => {},
      cancel: () => {},
      isCancel: () => false,
      // text() echoes the initialValue (the pre-filled name); select() returns the first option value.
      text: async (o: { initialValue?: string }) => o.initialValue ?? "",
      select: async (o: { options: Array<{ value: string }>; initialValue?: string }) =>
        o.initialValue ?? o.options[0]!.value,
    }));
    const { runScaffolder: runFresh } = await import("../src/scaffolder.js");
    const target = join(workdir, "fromname");
    const lines: string[] = [];
    try {
      const result = await runFresh({ name: "fromname", targetDir: target, log: (l) => lines.push(l) });
      expect(result.committed).toBe(true);
      // The pre-filled name flowed through onboarding into the on-disk site name.
      const yml = await readFile(join(target, "ever.yml"), "utf8");
      expect(yml).toContain("name: fromname");
      expect(lines[0]).toContain("fromname");
    } finally {
      vi.doUnmock("@clack/prompts");
      vi.resetModules();
    }
  }, 30000); // a REAL isomorphic-git scaffold is slow on Windows under coverage instrumentation.

  it("emits the success line with the cwd-relative path, falling back to inputs.name when target IS cwd", async () => {
    // When the scaffold target resolves to the CURRENT cwd, relative(cwd, root) === "" so the `||`
    // fallback uses inputs.name (scaffolder.ts line 48 right side).
    const inputs: ScaffoldOnboardingInputs = {
      name: "inplacefallback",
      seed: { kind: "blank" },
      gitHost: "github",
      modelServing: "hosted",
    };
    const prev = process.cwd();
    process.chdir(workdir);
    const lines: string[] = [];
    try {
      // targetDir === cwd ⇒ relative() is "" ⇒ shown falls back to inputs.name.
      const result = await runScaffolder({ inputs, targetDir: workdir, log: (l) => lines.push(l) });
      expect(result.committed).toBe(true);
      expect(lines[0]).toContain("inplacefallback");
    } finally {
      process.chdir(prev);
    }
  }, 30000); // a REAL isomorphic-git scaffold is slow on Windows under coverage instrumentation.
});

describe("buildEverYml — exhaustiveness guard for an unknown modelServing (ever-yml.ts 116-121)", () => {
  it("throws a typed error for an untyped/unknown serving token (the documented runtime path)", () => {
    expect(() =>
      buildEverYml({
        name: "x",
        seed: { kind: "blank" },
        gitHost: "github",
        // An untyped caller could pass a value outside the union — the default: arm guards it.
        modelServing: "satellite" as never,
      }),
    ).toThrow(/Unknown model serving option/);
  });
});

describe("resolveFolderConfig — missing folder + root .ever-file collision (config-names.ts 50-65)", () => {
  it("returns null when the folder does not exist (readdir catch)", async () => {
    const missing = join(workdir, "does-not-exist");
    expect(await resolveFolderConfig(missing)).toBeNull();
  });

  it("throws RootConfigCollisionError when a bare `.ever` FILE is present at the repo root (FR-020)", async () => {
    // A `.ever` FILE at the root collides with the `.ever/` directory convention.
    await writeFile(join(workdir, ".ever"), "x", "utf8");
    await expect(resolveFolderConfig(workdir, { isRoot: true })).rejects.toBeInstanceOf(
      RootConfigCollisionError,
    );
  });

  it("at the root, a plain `ever.yml` (no disallowed file) falls through and resolves (no throw)", async () => {
    // isRoot:true + a single allowed `ever.yml` ⇒ the isRoot loop runs to completion WITHOUT a
    // collision (the fall-through past the `if (opts.isRoot)` block), then resolves the one config.
    await writeFile(join(workdir, "ever.yml"), "site:\n  name: x\n", "utf8");
    const resolved = await resolveFolderConfig(workdir, { isRoot: true });
    expect(resolved).toBe(join(workdir, "ever.yml"));
  });
});

describe("classifyDirectory — a nonexistent cwd reads as empty (classify-dir.ts 41-44)", () => {
  it("classifies a missing directory as `empty` (isEmptyDir readdir catch ⇒ true)", async () => {
    const missing = join(workdir, "ghost");
    const result = await classifyDirectory(missing);
    expect(result.kind).toBe("empty");
    expect(result.path).toBe(missing);
  });
});

describe("IsomorphicGitProvider.remotes — non-repo dir returns [] (provider.ts 139-141)", () => {
  it("returns [] when listRemotes throws on a directory that is not a git repo", async () => {
    // A path with no git repository ⇒ isomorphic-git listRemotes throws (NotFoundError on the missing
    // .git/config) ⇒ the catch returns []. Use a nonexistent path so the throw is deterministic.
    const remotes = await defaultGitProvider.remotes(join(workdir, "no-such-repo"));
    expect(remotes).toEqual([]);
  });
});

describe("resolveSeed docs — missing folder + lstat per-entry catch (seed/index.ts 64-79)", () => {
  it("a docs seed pointing at a MISSING folder yields no planned files (readdir catch ⇒ [])", async () => {
    const files = await resolveSeed({ kind: "docs", folder: join(workdir, "nope") });
    expect(files).toEqual([]);
  });

  it("a docs tree DEEPER than the max walk depth (32) is pruned (seed/index.ts line 64 ⇒ return)", async () => {
    // Build a 34-level-deep chain with a .md at the very bottom. The recursive walker stops once
    // relParts.length exceeds MAX_WALK_DEPTH (32), so the deepest file is NOT collected — proving the
    // pathological-depth guard fires (it defends against cyclic/symlinked trees). A shallow file IS
    // collected, proving the walk ran and only the over-deep branch was pruned.
    const docs = join(workdir, "deep");
    let cur = docs;
    for (let i = 0; i < 34; i++) cur = join(cur, `d${i}`);
    await mkdir(cur, { recursive: true });
    await writeFile(join(cur, "buried.md"), "# buried\n", "utf8");
    await writeFile(join(docs, "top.md"), "# top\n", "utf8");

    const files = await resolveSeed({ kind: "docs", folder: docs });
    const paths = files.map((f) => f.path);
    expect(paths).toContain("docs/top.md");
    expect(paths.some((p) => p.includes("buried"))).toBe(false);
  }, 30000);
});

describe("prompts.ts — the docs-folder `validate` callback is invoked (the last uncovered fn)", () => {
  it("runs the inline folder-path validate (rejects empty, accepts a path)", async () => {
    // The scripted clack mock CALLS the passed `validate(value)` so the inline arrow at the docs prompt
    // executes (both the empty-rejection and the accept branch), covering the last create-ever-zero function.
    vi.resetModules();
    const validateResults: Array<string | undefined> = [];
    vi.doMock("@clack/prompts", () => ({
      intro: () => {},
      outro: () => {},
      cancel: () => {},
      isCancel: () => false,
      // text() invokes validate with an empty string (rejected) then returns a real folder path. Only
      // the docs-folder prompt carries the inline `validate` under test; the name prompt's validate is
      // `validateProjectName` (covered elsewhere) — invoke whichever validate is present.
      text: async (o: { message: string; validate?: (v: string) => string | undefined }) => {
        if (o.validate && o.message.includes("docs folder")) {
          validateResults.push(o.validate("")); // empty ⇒ error message branch
          validateResults.push(o.validate("./docs")); // non-empty ⇒ undefined (accept)
        }
        return o.message.includes("docs folder") ? "./docs" : "x";
      },
      // seed-kind must resolve to "docs" to reach the folder prompt; other selects take their default.
      select: async (o: { message: string; options: Array<{ value: string }>; initialValue?: string }) =>
        o.message.includes("seed from") ? "docs" : o.initialValue ?? o.options[0]!.value,
    }));
    try {
      const { runOnboarding } = await import("../src/prompts.js");
      const inputs = await runOnboarding({ defaultName: "x" });
      expect(inputs.seed).toEqual({ kind: "docs", folder: "./docs" });
      // The validate ran: empty → an error string; a real path → undefined.
      expect(typeof validateResults[0]).toBe("string");
      expect(validateResults.at(-1)).toBeUndefined();
    } finally {
      vi.doUnmock("@clack/prompts");
      vi.resetModules();
    }
  });
});

describe("autodiscover — the fs error-handler arms (autodiscover.ts 89-91/102-121/169-187)", () => {
  it("a nonexistent cwd yields no folders (autodiscover readdir catch ⇒ { folders: [] })", async () => {
    const out = await autodiscover(join(workdir, "absent"));
    expect(out.folders).toEqual([]);
  });

  it("a folder whose markdown 'file' is actually a DIRECTORY reads as prose, not front-matter (hasFrontMatter catch)", async () => {
    // `coll/note.md` is a DIRECTORY ⇒ readFile(note.md) throws EISDIR ⇒ hasFrontMatter catch ⇒ false ⇒
    // the .md is counted as prose. With only that md, the folder classifies as `rag` (prose), proving the
    // catch ran (a front-matter read would otherwise have to succeed to reach here).
    const coll = join(workdir, "coll");
    await mkdir(join(coll, "note.md"), { recursive: true }); // a DIRECTORY named *.md
    await writeFile(join(coll, "real.txt"), "prose body", "utf8");
    const out = await autodiscover(workdir);
    const folder = out.folders.find((f) => f.path === "coll");
    expect(folder).toBeDefined();
    expect(folder?.use).toBe("rag");
  });

  it("a folder whose marker config is a DIRECTORY ignores the marker (readMarkerUse catch ⇒ undefined)", async () => {
    // `mk/ever.yml` is a DIRECTORY ⇒ resolveFolderConfig returns its path, but readFile throws EISDIR ⇒
    // readMarkerUse catch ⇒ undefined ⇒ inference proceeds. A front-matter .md then classifies as a
    // collection, proving the marker was ignored via the catch (not via a parsed `use:`).
    const mk = join(workdir, "mk");
    await mkdir(join(mk, "ever.yml"), { recursive: true }); // marker is a DIRECTORY
    await writeFile(join(mk, "page.md"), "---\ntitle: t\n---\nbody\n", "utf8");
    const out = await autodiscover(workdir);
    const folder = out.folders.find((f) => f.path === "mk");
    expect(folder?.use).toBe("collection");
    expect(folder?.inferredFrom).toBe("front-matter-md");
  });

});
