/**
 * memory-tool.test.ts — the creds-free, FS-backed DEFAULT memory driver actually persists.
 *
 * Re-audit #11: `buildMemoryTools` collapses to `{}` without a MemoryStore, so before this the
 * memory tool's persistence was never exercised end-to-end against a real driver. These tests wire
 * the real `unstorage` `fs` driver via {@link fsMemoryStore} / {@link defaultMemoryStore} and assert
 * the core property the audit demanded: a written memory note SURVIVES a read — across a fresh store
 * instance pointed at the same directory (i.e. across a session), with the bytes really on disk.
 *
 * No credentials, no network: local filesystem only, under an OS temp dir cleaned up after.
 */

import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  fsMemoryStore,
  defaultMemoryStore,
  resolveMemoryStore,
  buildMemoryTools,
  MEMORY_ROOT,
  DEFAULT_MEMORY_DRIVER,
} from "../src/memory-tool.js";
import { ALLOW_ALL_GATE } from "@ever-zero/core";
import type { LoopEvent } from "../src/tool-loop.js";

let baseDir: string;

beforeEach(() => {
  baseDir = mkdtempSync(join(tmpdir(), "ever-mem-"));
});

afterEach(() => {
  rmSync(baseDir, { recursive: true, force: true });
});

describe("fsMemoryStore — the creds-free FS default driver persists", () => {
  it("a written memory note survives a read (same store instance)", async () => {
    const mem = fsMemoryStore({ baseDir });
    await mem.write("notes/welcome.md", "remember the launch date");
    const read = await mem.read("notes/welcome.md");
    expect(read).toBe("remember the launch date");
  });

  it("a written note survives a read from a FRESH store over the same dir (across a session)", async () => {
    // Write with one store, then drop it and read with a brand-new store pointed at the same
    // baseDir — this is the cross-session persistence the memory tool exists to provide (FR-008).
    const writer = fsMemoryStore({ baseDir });
    await writer.write("recall/key.md", "value-1234");

    const reader = fsMemoryStore({ baseDir });
    expect(await reader.read("recall/key.md")).toBe("value-1234");
  });

  it("really writes bytes to <baseDir>/.ever/memory/... on disk", async () => {
    const mem = fsMemoryStore({ baseDir });
    await mem.write("notes/foo.md", "on-disk-payload");
    // The colon-namespaced key maps to nested dirs via the fs driver.
    const onDisk = join(baseDir, ".ever", "memory", "notes", "foo.md");
    expect(existsSync(onDisk)).toBe(true);
    expect(readFileSync(onDisk, "utf8")).toBe("on-disk-payload");
  });

  it("read returns null for a note that was never written", async () => {
    const mem = fsMemoryStore({ baseDir });
    expect(await mem.read("never/there.md")).toBeNull();
  });

  it("update overwrites and the new value survives a read", async () => {
    const mem = fsMemoryStore({ baseDir });
    await mem.write("p.md", "v1");
    await mem.update("p.md", "v2");
    expect(await mem.read("p.md")).toBe("v2");
  });

  it("delete removes a note so a later read returns null", async () => {
    const mem = fsMemoryStore({ baseDir });
    await mem.write("gone.md", "bye");
    expect(await mem.read("gone.md")).toBe("bye");
    await mem.delete("gone.md");
    expect(await mem.read("gone.md")).toBeNull();
  });

  it("list returns root-relative paths of written notes", async () => {
    const mem = fsMemoryStore({ baseDir });
    await mem.write("a.md", "1");
    await mem.write("sub/b.md", "2");
    const all = (await mem.list()).sort();
    expect(all).toContain("a.md");
    expect(all).toContain("sub:b.md");
  });

  it("addresses the SAME note via /memory/x, memory/x, and x (path normalization)", async () => {
    const mem = fsMemoryStore({ baseDir });
    await mem.write("/memory/same.md", "once");
    expect(await mem.read("memory/same.md")).toBe("once");
    expect(await mem.read("same.md")).toBe("once");
  });

  it("a custom `root` namespaces the on-disk layout", async () => {
    const mem = fsMemoryStore({ baseDir, root: "scratch/" });
    await mem.write("x.md", "y");
    expect(existsSync(join(baseDir, "scratch", "x.md"))).toBe(true);
    expect(await mem.read("x.md")).toBe("y");
  });
});

describe("defaultMemoryStore / resolveMemoryStore", () => {
  it("defaultMemoryStore is the FS default and round-trips a write→read", async () => {
    const mem = defaultMemoryStore({ baseDir });
    await mem.write("d.md", "persisted");
    expect(await mem.read("d.md")).toBe("persisted");
  });

  it("resolveMemoryStore returns the injected store verbatim when one is given", () => {
    const injected = fsMemoryStore({ baseDir });
    expect(resolveMemoryStore(injected, false, { baseDir })).toBe(injected);
    expect(resolveMemoryStore(injected, true, { baseDir })).toBe(injected);
  });

  it("resolveMemoryStore falls back to the FS default when enabled and none injected", async () => {
    const mem = resolveMemoryStore(undefined, true, { baseDir });
    expect(mem).toBeDefined();
    await mem!.write("r.md", "fallback");
    expect(await mem!.read("r.md")).toBe("fallback");
  });

  it("resolveMemoryStore returns undefined when not enabled and none injected (FR-002 zero-cost)", () => {
    expect(resolveMemoryStore(undefined, false, { baseDir })).toBeUndefined();
  });

  it("DEFAULT_MEMORY_DRIVER is `fs` and MEMORY_ROOT is `.ever/memory/`", () => {
    expect(DEFAULT_MEMORY_DRIVER).toBe("fs");
    expect(MEMORY_ROOT).toBe(".ever/memory/");
  });
});

describe("buildMemoryTools over the FS default — the tool the model drives persists", () => {
  it("memory.write then memory.read returns the persisted contents framed as DATA", async () => {
    const events: LoopEvent[] = [];
    const mem = fsMemoryStore({ baseDir });
    const tools = buildMemoryTools(mem, ALLOW_ALL_GATE, (e) => events.push(e));

    const write = tools["memory.write"] as unknown as {
      execute: (a: unknown) => Promise<string>;
    };
    const read = tools["memory.read"] as unknown as {
      execute: (a: unknown) => Promise<string>;
    };

    const writeOut = await write.execute({ path: "agent/seen.md", contents: "the user prefers dark mode" });
    expect(writeOut).toContain("<tool-result");
    expect(writeOut).toContain("agent/seen.md");

    // The note really persisted: a fresh read tool over a fresh store sees it (cross-session).
    const reader = fsMemoryStore({ baseDir });
    const readTools = buildMemoryTools(reader, ALLOW_ALL_GATE, () => {});
    const readTool = readTools["memory.read"] as unknown as {
      execute: (a: unknown) => Promise<string>;
    };
    const readOut = await readTool.execute({ path: "agent/seen.md" });
    expect(readOut).toContain("the user prefers dark mode");

    // Same-store read also returns it (sanity).
    const sameOut = await read.execute({ path: "agent/seen.md" });
    expect(sameOut).toContain("the user prefers dark mode");
  });

  it("memory.update / memory.list / memory.delete drive the store and frame results as DATA", async () => {
    const mem = fsMemoryStore({ baseDir });
    const tools = buildMemoryTools(mem, ALLOW_ALL_GATE, () => {});
    const tool = (name: string) =>
      tools[name] as unknown as { execute: (a: unknown) => Promise<string> };

    // write → update → list → delete, each through the dynamicTool.execute the model would call.
    await tool("memory.write").execute({ path: "notes/a.md", contents: "v1" });
    const updated = await tool("memory.update").execute({ path: "notes/a.md", contents: "v2" });
    expect(updated).toContain("notes/a.md");

    const listed = await tool("memory.list").execute({ path: "notes" });
    expect(listed).toContain("a.md"); // the listed note (store may normalize the separator)

    const deleted = await tool("memory.delete").execute({ path: "notes/a.md" });
    expect(deleted).toContain("notes/a.md");

    // After delete, listing the prefix no longer surfaces it (the delete really happened).
    const afterDelete = await tool("memory.list").execute({ path: "notes" });
    expect(afterDelete).not.toContain("a.md");
  });

  it("memory.update defaults to empty contents when none are supplied", async () => {
    const mem = fsMemoryStore({ baseDir });
    const tools = buildMemoryTools(mem, ALLOW_ALL_GATE, () => {});
    const tool = (name: string) =>
      tools[name] as unknown as { execute: (a: unknown) => Promise<string> };
    await tool("memory.write").execute({ path: "notes/b.md", contents: "seed" });
    // No `contents` field → the `?? ""` default writes an empty note (never throws).
    const out = await tool("memory.update").execute({ path: "notes/b.md" });
    expect(out).toContain("notes/b.md");
  });

  it("memory.list with no path lists ALL notes (the `a.path || undefined` fallback)", async () => {
    const mem = fsMemoryStore({ baseDir });
    const tools = buildMemoryTools(mem, ALLOW_ALL_GATE, () => {});
    const tool = (name: string) =>
      tools[name] as unknown as { execute: (a: unknown) => Promise<string> };
    await tool("memory.write").execute({ path: "root.md", contents: "x" });
    // An empty path string → `a.path || undefined` → list everything.
    const all = await tool("memory.list").execute({ path: "" });
    expect(all).toContain("root.md");
  });

  it("buildMemoryTools(undefined) stays the zero-cost baseline (`{}`, FR-002)", () => {
    const tools = buildMemoryTools(undefined, ALLOW_ALL_GATE, () => {});
    expect(Object.keys(tools)).toHaveLength(0);
  });
});
