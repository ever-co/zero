import { describe, expect, it, vi } from "vitest";

// Expose the physical I/O, including short reads. An unbounded readFile would give
// the same classification for ASCII text, so checking the result alone is insufficient.
const io = vi.hoisted(() => ({
  contents: Buffer.alloc(0),
  read: 0,
  closes: 0,
  fail: false,
  whole: 0,
}));

vi.mock("node:fs/promises", async (importActual) => {
  const fs = await importActual<typeof import("node:fs/promises")>();
  return {
    ...fs,
    readdir: async (folder: string) => folder === "site" ? ["docs"] : ["article.md"],
    stat: async () => ({ isDirectory: () => true }),
    readFile: async () => {
      io.whole++;
      return io.contents.toString();
    },
    open: async () => ({
      async read(buffer: Buffer, offset: number, length: number) {
        if (io.fail) throw new Error("read interrupted");
        const bytesRead = io.contents.copy(buffer, offset, io.read, io.read + Math.min(length, 2));
        io.read += bytesRead;
        return { buffer, bytesRead };
      },
      async close() { io.closes++; },
    }),
  };
});

import { autodiscover, FRONT_MATTER_SNIFF_BYTES } from "../src/onramp/autodiscover.js";

describe("Markdown classification I/O", () => {
  it("stops at the byte limit even when many short reads are needed", async () => {
    io.contents = Buffer.from(" ".repeat(FRONT_MATTER_SNIFF_BYTES) + "---\nbody");
    io.read = io.closes = io.whole = 0;
    io.fail = false;
    expect((await autodiscover("site")).folders[0]?.use).toBe("rag");
    expect(io.whole).toBe(0);
    expect(io.read).toBe(FRONT_MATTER_SNIFF_BYTES);
    expect(io.closes).toBe(1);
  });

  it("handles a split BOM and fence without reading the whole document", async () => {
    io.contents = Buffer.from("\uFEFF ---\n" + "x".repeat(8192));
    io.read = io.closes = io.whole = 0;
    io.fail = false;
    expect((await autodiscover("site")).folders[0]?.use).toBe("collection");
    expect(io.whole).toBe(0);
    expect(io.read).toBeLessThanOrEqual(FRONT_MATTER_SNIFF_BYTES);
    expect(io.closes).toBe(1);
  });

  it("closes after an interrupted read and keeps the prose fallback", async () => {
    io.contents = Buffer.from("text");
    io.read = io.closes = io.whole = 0;
    io.fail = true;
    expect((await autodiscover("site")).folders[0]?.use).toBe("rag");
    expect(io.closes).toBe(1);
  });
});
