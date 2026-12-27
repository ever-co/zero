/**
 * resolveAuthor — the cross-platform operator-identity resolver stamped on teaching-journal entries
 * and shadow cut-overs (FR-016, FR-024). POSIX uses USER, Windows uses USERNAME; an unset/empty
 * env falls back to "unknown" so an entry is never left unstamped.
 */

import { describe, expect, it } from "vitest";
import { resolveAuthor, UNKNOWN_AUTHOR } from "../src/author.js";

describe("resolveAuthor — provenance identity (FR-016 / FR-024)", () => {
  it("reads USER (POSIX) when set", () => {
    expect(resolveAuthor({ USER: "ada" } as NodeJS.ProcessEnv)).toBe("ada");
  });

  it("reads USERNAME (Windows) when USER is absent", () => {
    expect(resolveAuthor({ USERNAME: "grace" } as NodeJS.ProcessEnv)).toBe("grace");
  });

  it("prefers USER over USERNAME when both are set", () => {
    expect(resolveAuthor({ USER: "ada", USERNAME: "grace" } as NodeJS.ProcessEnv)).toBe("ada");
  });

  it("falls back to UNKNOWN_AUTHOR when neither var is set", () => {
    expect(resolveAuthor({} as NodeJS.ProcessEnv)).toBe(UNKNOWN_AUTHOR);
    expect(UNKNOWN_AUTHOR).toBe("unknown");
  });

  it("treats an empty / whitespace-only value as unset", () => {
    expect(resolveAuthor({ USER: "" } as NodeJS.ProcessEnv)).toBe(UNKNOWN_AUTHOR);
    expect(resolveAuthor({ USER: "   " } as NodeJS.ProcessEnv)).toBe(UNKNOWN_AUTHOR);
  });

  it("trims surrounding whitespace from a real name", () => {
    expect(resolveAuthor({ USER: "  ada  " } as NodeJS.ProcessEnv)).toBe("ada");
  });

  it("defaults to process.env when no env is passed (does not throw)", () => {
    expect(typeof resolveAuthor()).toBe("string");
  });
});
