/**
 * @ever-zero/plugin-runtime-flue · test/native-default.test.ts — T038: native-default guard (P8/OSS-only).
 *
 * The load-bearing OSS-only-defaults + modularity-first invariant: with NO Flue token selected the
 *   plugin contributes NOTHING and engages NONE of Flue's surface — `apply` is false, so the kernel
 *   never instantiates the runtime, never reaches the request-path facet, and never imports
 *   `@flue/runtime`. Statically: NO module in `src/` carries a TOP-LEVEL (eager) `import ... from
 *   "@flue/*"` — every reference to Flue's published surface is a STRING TEMPLATE (the generated
 *   `createAgent` module) or lives behind a function the selected-and-installed boot path calls, so a
 *   plain native project pulls zero Flue code and pays zero per-request indirection (FR-019/FR-021).
 *
 * Pure static scan + the `apply` predicate. Creds-free, Flue-toolchain-free.
 */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { globSync } from "node:fs";

import plugin from "../src/index.js";
import type { Config, Env } from "@ever-zero/plugin";

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, "..", "src");

function srcFiles(): string[] {
  return globSync("**/*.ts", { cwd: SRC }).map((rel) => join(SRC, rel));
}

/** Detect a TOP-LEVEL (module-scope, eager) static import of any `@flue/*` package. */
function hasEagerFlueImport(text: string): boolean {
  // A static `import ... from "@flue/..."` / `import "@flue/..."` at the start of a line (module scope).
  // `import("@flue/...")` (dynamic) and string templates do NOT match — those are lazy / inert.
  return /^\s*import\b[^\n]*?["']@flue\/[^"']*["']/m.test(text);
}

function applies(cfg: Record<string, unknown>): boolean {
  const apply = plugin.apply;
  if (typeof apply !== "function") return false;
  return apply(cfg as unknown as Config, {} as Env);
}

describe("native-default guard — no Flue token engages nothing (P8 / OSS-only-defaults)", () => {
  it("apply is false for a native/empty config — the plugin contributes nothing", () => {
    expect(applies({})).toBe(false);
    expect(applies({ runtime: "native" })).toBe(false);
    expect(applies({ providers: { agent: "native" } })).toBe(false);
  });

  it("no src module eagerly imports @flue/* at module scope (zero pull on a native project)", () => {
    const offenders: string[] = [];
    for (const file of srcFiles()) {
      if (hasEagerFlueImport(readFileSync(file, "utf8"))) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });

  it("importing the plugin module itself triggers no Flue load (the default export is inert)", () => {
    // The static `import plugin from "../src/index.js"` above already executed at suite load. If any
    // module had eagerly imported @flue/*, resolution would have failed (@flue is not installed) — the
    // suite would not have reached this assertion. Reaching here proves the import graph is Flue-free.
    expect(typeof plugin).toBe("object");
    expect(plugin.name).toBe("@ever-zero/plugin-runtime-flue");
  });
});
