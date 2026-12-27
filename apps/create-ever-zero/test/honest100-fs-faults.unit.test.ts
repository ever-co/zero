/**
 * Branch-coverage closure — the create-ever-zero fs error-handler arms that NO portable real-fs state
 * can deterministically force on every OS (a per-entry lstat/stat throw, or a readdir that throws
 * AFTER stat reported a directory — an inherent TOCTOU race). These are REAL behaviors of the
 * documented `catch` handlers: when the fs call throws, the walker must skip the entry / fall back.
 *
 * We assert that real behavior by mocking `node:fs/promises` to throw ONLY for a sentinel path and to
 * delegate to the actual implementation otherwise — so the readable siblings still flow through the
 * real readdir/readFile, and only the targeted throw exercises the catch. This is the honest way to
 * cover an error handler whose trigger is a race / OS-specific failure, not a fake of the unit itself.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A real fs/promises whose lstat/stat/readdir throw for a sentinel substring, else delegate.
vi.mock("node:fs/promises", async (importActual) => {
  const actual = await importActual<typeof import("node:fs/promises")>();
  // Return a REJECTED promise (not a sync throw) for the sentinel so both `await fn()` call sites and
  // `fn().catch(...)` call sites observe the failure the same way the real fs would on an I/O error.
  const wrap =
    <A extends unknown[], R>(fn: (...a: A) => Promise<R>, sentinel: string) =>
    (...args: A): Promise<R> => {
      if (typeof args[0] === "string" && (args[0] as string).includes(sentinel)) {
        return Promise.reject(new Error(`forced-throw:${sentinel}`));
      }
      return fn(...args);
    };
  return {
    ...actual,
    default: actual,
    // lstat throws for a "THROW-LSTAT" entry (seed/index.ts per-entry catch).
    lstat: wrap(actual.lstat, "THROW-LSTAT"),
    // stat throws for a "THROW-STAT" entry (autodiscover per-entry catch).
    stat: wrap(actual.stat, "THROW-STAT"),
    // readdir throws for a "THROW-READDIR" folder (autodiscover classifyFolder readdir catch).
    readdir: wrap(actual.readdir, "THROW-READDIR"),
    // readFile throws for a "THROW-READFILE" file (seed/index.ts `.catch(()=>null)` ⇒ skip).
    readFile: wrap(actual.readFile, "THROW-READFILE"),
  };
});

const { mkdir, mkdtemp, rm, writeFile } = await import("node:fs/promises");
const { tmpdir } = await import("node:os");
const { join } = await import("node:path");
const { resolveSeed } = await import("../src/seed/index.js");
const { autodiscover } = await import("../src/onramp/autodiscover.js");

let workdir: string;

beforeEach(async () => {
  // mkdtemp/mkdir/writeFile delegate to the real impl (the sentinel substrings never match here).
  workdir = await mkdtemp(join(tmpdir(), "ever-fsfault-"));
});

afterEach(async () => {
  await rm(workdir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe("seed/index.ts collectDocs — a per-entry lstat throw is skipped (77-79)", () => {
  it("skips the entry whose lstat throws while still copying its readable sibling", async () => {
    const docs = join(workdir, "docs");
    await mkdir(docs, { recursive: true });
    await writeFile(join(docs, "good.md"), "# good\n", "utf8");
    await writeFile(join(docs, "THROW-LSTAT.md"), "# bad\n", "utf8");

    const files = await resolveSeed({ kind: "docs", folder: docs });
    // The lstat-throwing entry was skipped; the readable sibling still flowed through.
    const paths = files.map((f) => f.path);
    expect(paths).toContain("docs/good.md");
    expect(paths.some((p) => p.includes("THROW-LSTAT"))).toBe(false);
  });
});

describe("seed/index.ts collectDocs — a doc file whose readFile fails is skipped (85)", () => {
  it("skips a .md whose readFile throws (`.catch(()=>null)` ⇒ contents===null ⇒ continue)", async () => {
    const docs = join(workdir, "docs");
    await mkdir(docs, { recursive: true });
    await writeFile(join(docs, "good.md"), "# good\n", "utf8");
    // A real .md whose readFile throws ⇒ contents === null ⇒ the entry is skipped (seed/index.ts 85).
    await writeFile(join(docs, "THROW-READFILE.md"), "# bad\n", "utf8");

    const files = await resolveSeed({ kind: "docs", folder: docs });
    const paths = files.map((f) => f.path);
    expect(paths).toContain("docs/good.md");
    expect(paths.some((p) => p.includes("THROW-READFILE"))).toBe(false);
  });
});

describe("autodiscover.ts — the per-entry stat catch + classifyFolder readdir catch", () => {
  it("skips a top-level entry whose stat() throws (185-187 ⇒ isDir=false ⇒ skipped)", async () => {
    // 'THROW-STAT' folder exists, but stat(.../THROW-STAT) throws ⇒ treated as not-a-dir ⇒ skipped.
    await mkdir(join(workdir, "THROW-STAT"), { recursive: true });
    // A normal sibling collection so the scan still returns something meaningful.
    const ok = join(workdir, "okcoll");
    await mkdir(ok, { recursive: true });
    await writeFile(join(ok, "page.md"), "---\ntitle: t\n---\nbody\n", "utf8");

    const out = await autodiscover(workdir);
    expect(out.folders.find((f) => f.path === "THROW-STAT")).toBeUndefined();
    expect(out.folders.find((f) => f.path === "okcoll")?.use).toBe("collection");
  });

  it("classifies a folder whose readdir throws as ignored (119-121 ⇒ ignore ⇒ not recorded)", async () => {
    // 'THROW-READDIR' stat()s as a directory, but readdir(folder) throws inside classifyFolder ⇒ the
    // catch returns { use: 'ignore' } ⇒ the folder is not recorded.
    await mkdir(join(workdir, "THROW-READDIR"), { recursive: true });
    const out = await autodiscover(workdir);
    expect(out.folders.find((f) => f.path === "THROW-READDIR")).toBeUndefined();
  });
});
