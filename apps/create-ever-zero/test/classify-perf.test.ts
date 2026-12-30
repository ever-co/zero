/**
 * Spec 011 T042 (FR-008, NFR-005, §24.7). Charge one millisecond of virtual
 * time per prefix read so the budget is independent of CI disk and CPU load.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { basename, join } from "node:path";

const scan = vi.hoisted(() => ({
  root: [] as string[],
  entries: [] as string[],
  lists: [] as string[],
  fence: "",
  opened: 0,
  active: 0,
  peak: 0,
  bytes: 0,
  whole: 0,
}));

vi.mock("node:fs/promises", async (importActual) => ({
  ...await importActual<typeof import("node:fs/promises")>(),
  async readdir(dir: string) {
    scan.lists.push(dir);
    return dir === "site" ? scan.root : scan.entries;
  },
  async stat() { return { isDirectory: () => true }; },
  async readFile(path: string) {
    if (path.endsWith(".md")) scan.whole++;
    return path.endsWith("ever.yml") ? "use: assets" : "{}";
  },
  async open(path: string) {
    scan.opened++;
    scan.active++;
    scan.peak = Math.max(scan.peak, scan.active);
    return {
      async read(buffer: Buffer, offset: number, length: number) {
        await new Promise<void>((done) => setTimeout(done, 1));
        if (basename(path) === "unreadable.md") throw new Error("read failed");
        scan.bytes += length;
        buffer.fill(120, offset, offset + length);
        if (basename(path) === scan.fence) buffer.write("---", offset);
        return { buffer, bytesRead: length };
      },
      async close() { scan.active--; },
    };
  },
}));

import { classifyDirectory } from "../src/onramp/classify-dir.js";

const fetchAttempt = vi.fn(() => { throw new Error("Unexpected network request"); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetchAttempt);
  scan.root = ["posts", "node_modules"];
  scan.entries = Array.from({ length: 512 }, (_, i) => i + ".md");
  scan.lists = [];
  scan.fence = "";
  scan.opened = scan.active = scan.peak = scan.bytes = scan.whole = 0;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  expect(fetchAttempt).not.toHaveBeenCalled();
  expect(scan.whole).toBe(0);
  expect(scan.active).toBe(0);
});

async function classify() {
  const result = classifyDirectory("site");
  await vi.runAllTimersAsync();
  return result;
}

describe("folder classification work", () => {
  it("bounds handles and read time for 512 prose files", async () => {
    const start = Date.now();
    expect(await classify()).toMatchObject({
      kind: "has-content",
      content: { folders: [{ path: "posts", use: "rag" }] },
    });
    expect(Date.now() - start).toBeLessThanOrEqual(130);
    expect(scan.opened).toBe(512);
    expect(scan.bytes).toBe(512 * 64);
    expect(scan.peak).toBeLessThanOrEqual(4);
    expect(scan.lists).toEqual(["site", join("site", "posts")]);
  });

  it("reuses the listing but never a previous classification", async () => {
    scan.root = [".git"];
    expect(await classify()).toMatchObject({ kind: "empty" });
    scan.root = ["astro.config.mjs", "posts"];
    expect(await classify()).toMatchObject({ kind: "detected-app" });
    scan.root = ["posts"];
    scan.entries.push("ever.yml");
    expect(await classify()).toMatchObject({
      content: { folders: [{ use: "assets", inferredFrom: "marker" }] },
    });
    expect(scan.opened).toBe(0);
    expect(scan.lists).toEqual(["site", "site", "site", join("site", "posts")]);
  });

  it("reads just the first file when it already identifies a collection", async () => {
    scan.fence = "0.md";
    expect(await classify()).toMatchObject({ content: { folders: [{ use: "collection" }] } });
    expect(scan.opened).toBe(1);
  });

  it("finds front matter in the final incomplete group", async () => {
    scan.fence = "511.md";
    expect(await classify()).toMatchObject({ content: { folders: [{ use: "collection" }] } });
    expect(scan.opened).toBe(512);
    expect(scan.peak).toBeLessThanOrEqual(4);
  });

  it("finishes an active group on a match and skips the rest, even with a read failure", async () => {
    scan.entries[1] = "unreadable.md";
    scan.fence = "2.md";
    expect(await classify()).toMatchObject({ content: { folders: [{ use: "collection" }] } });
    expect(scan.opened).toBeGreaterThanOrEqual(3);
    expect(scan.opened).toBeLessThanOrEqual(5);
  });
});
