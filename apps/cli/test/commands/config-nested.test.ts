/**
 * `0 config --set` now supports NESTED dot-paths into ever.yml (gap #7 / B2-config: it used to set a
 * single shallow key, deferred to M2). These tests assert the REAL data write:
 *   - `setDeep` is the pure helper — a single segment sets a shallow key (historical behavior), a
 *     dot-path (`a.b.c=v`) descends into / creates the intermediate blocks, siblings are preserved,
 *     and a scalar in the path is overwritten so the deeper key can land (last-write-wins);
 *   - `0 config --set a.b.c=v` writes the nested value to ever.yml on disk and reads back equal;
 *   - a shallow `--set agent=x` still works exactly as before;
 *   - an empty key / a `--set` without `=` is rejected (exit 2) and writes nothing.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { readEverYml, writeEverYml, setDeep } from "../../src/ever-yml.js";
import Config from "../../src/commands/config.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";

function makeCtx(dir: string): CommandContext {
  return {
    cwd: dir,
    isEverRepo: true,
    repo: {
      cwd: dir,
      isEverRepo: true,
      dirState: "ever-repo",
      detectedApp: null,
      everYmlPath: path.join(dir, "ever.yml"),
      everDir: path.join(dir, ".ever"),
    },
    agent: null,
    agentOffline: false,
    resolved: null,
    journal: {} as never,
    git: {} as never,
    config: {},
    profile: null,
    log: vi.fn(),
  };
}

/** Drive Config.oneShot with a canned `--set` flag (mirrors the oclif parse output). */
function run(
  setFlag: string | undefined,
  ctx: CommandContext,
): Promise<{ ok: boolean; exitCode: number; output: unknown }> {
  const inst = new (Config as never as { new (a: unknown[], b: unknown): Record<string, unknown> })([], {});
  inst.parse = async () => ({ flags: setFlag === undefined ? {} : { set: setFlag } });
  return (inst.oneShot as (c: CommandContext) => Promise<{ ok: boolean; exitCode: number; output: unknown }>)(ctx);
}

describe("setDeep — pure nested-set helper (Principle 1: reviewable data, never mutates input)", () => {
  it("a single segment sets a shallow top-level key (historical behavior)", () => {
    const doc = setDeep({ plugins: ["a"] }, "agent", "ai-sdk");
    expect(doc).toEqual({ plugins: ["a"], agent: "ai-sdk" });
  });

  it("a dot-path descends into / CREATES the intermediate blocks", () => {
    const doc = setDeep({}, "build.css.minify", "true");
    expect(doc).toEqual({ build: { css: { minify: "true" } } });
  });

  it("preserves untouched siblings + sibling blocks (a minimal diff)", () => {
    const before = { agent: "ai-sdk", build: { target: "node", css: { theme: "dark" } } };
    const after = setDeep(before, "build.css.minify", "true");
    expect(after).toEqual({
      agent: "ai-sdk",
      build: { target: "node", css: { theme: "dark", minify: "true" } },
    });
  });

  it("does NOT mutate the input document (returns a fresh doc)", () => {
    const input = { build: { css: { theme: "dark" } } };
    setDeep(input, "build.css.minify", "true");
    expect(input).toEqual({ build: { css: { theme: "dark" } } });
  });

  it("overwrites a scalar in the path so a deeper key can land (last write wins)", () => {
    const doc = setDeep({ a: { b: "scalar" } }, "a.b.c", "v");
    expect(doc).toEqual({ a: { b: { c: "v" } } });
  });

  it("treats a numeric-looking segment as an object KEY (blocks are records, not arrays)", () => {
    const doc = setDeep({}, "rules.0.allow", "content");
    expect(doc).toEqual({ rules: { "0": { allow: "content" } } });
  });
});

describe("0 config --set — nested dot-path persists to ever.yml (gap #7)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await makeEverRepo(dir);
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("writes a NESTED value (`a.b.c=v`) into the on-disk ever.yml and reads it back", async () => {
    const result = await run("build.css.minify=true", makeCtx(dir));
    expect(result.ok).toBe(true);
    expect(result.output).toEqual({ set: { key: "build.css.minify", value: "true" } });

    // REAL data write: the nested block was created in ever.yml on disk.
    const doc = await readEverYml(dir);
    expect(doc.build).toEqual({ css: { minify: "true" } });
  });

  it("merges a nested set into an EXISTING block without clobbering siblings", async () => {
    await writeEverYml(dir, { agent: "ai-sdk", build: { target: "node" } });
    const result = await run("build.css.minify=true", makeCtx(dir));
    expect(result.ok).toBe(true);

    const doc = await readEverYml(dir);
    expect(doc).toMatchObject({
      agent: "ai-sdk",
      build: { target: "node", css: { minify: "true" } },
    });
  });

  it("a value containing '=' keeps everything after the first '=' (e.g. a query/url)", async () => {
    const result = await run("meta.redirect=/go?to=home", makeCtx(dir));
    expect(result.ok).toBe(true);
    const doc = await readEverYml(dir);
    expect(doc.meta).toEqual({ redirect: "/go?to=home" });
  });

  it("a SHALLOW set still works exactly as before (`agent=ai-sdk`)", async () => {
    await run("agent=ai-sdk", makeCtx(dir));
    const doc = await readEverYml(dir);
    expect(doc.agent).toBe("ai-sdk");
  });

  it("rejects a `--set` with no '=' (exit 2) and writes nothing", async () => {
    const result = await run("justkey", makeCtx(dir));
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(2);
    await expect(fs.access(path.join(dir, "ever.yml"))).resolves.toBeUndefined();
    // the file makeEverRepo wrote is untouched (no new keys).
    const doc = await readEverYml(dir);
    expect(doc).toEqual({ plugins: [] });
  });

  it("rejects an empty key (`=v`) (exit 2)", async () => {
    const result = await run("=oops", makeCtx(dir));
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(2);
  });
});
