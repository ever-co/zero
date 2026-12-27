/**
 * @ever-zero/traffic-prerender — coverage closure.
 *
 * Drives the previously-uncovered NON-ENOENT re-throw arms of FsTrafficStore's readers: a real-but-
 * not-found error (ENOENT) degrades to null/[] (already covered), but a DIFFERENT fs error (e.g.
 * EACCES) must PROPAGATE — never be swallowed as "not yet committed". An injected fs whose readFile/
 * readdir throws a non-ENOENT error exercises those `throw err` lines with genuine observable behavior.
 */

import { describe, expect, it } from "vitest";

import { FsTrafficStore } from "../src/index.js";
import type { TrafficStoreFs } from "../src/store/traffic-store.js";

function throwingFs(code: string): TrafficStoreFs {
  const err = Object.assign(new Error(`fs error: ${code}`), { code });
  return {
    mkdir: async () => undefined,
    writeFile: async () => undefined,
    readFile: async () => {
      throw err;
    },
    readdir: async () => {
      throw err;
    },
  };
}

describe("FsTrafficStore — a non-ENOENT fs error PROPAGATES (never swallowed as empty)", () => {
  it("readLatest re-throws a non-ENOENT readFile error (e.g. EACCES)", async () => {
    const store = new FsTrafficStore({ everDir: "/ever", fs: throwingFs("EACCES") });
    await expect(store.readLatest()).rejects.toThrow(/EACCES/);
  });

  it("listSummaries re-throws a non-ENOENT readdir error (e.g. EACCES)", async () => {
    const store = new FsTrafficStore({ everDir: "/ever", fs: throwingFs("EACCES") });
    await expect(store.listSummaries()).rejects.toThrow(/EACCES/);
  });

  it("an ENOENT still degrades to the not-yet-committed empty state (null / [])", async () => {
    const store = new FsTrafficStore({ everDir: "/ever", fs: throwingFs("ENOENT") });
    expect(await store.readLatest()).toBeNull();
    expect(await store.listSummaries()).toEqual([]);
  });
});
