/**
 * @ever-zero/plugin-runtime-flue · test/no-vendor-leak.test.ts — T018: integration discipline (NFR-003).
 *
 * 044 is an INTEGRATION spec (the @ever-zero/deploy-vercel precedent): Ever Zero consumes ONLY Flue's PUBLISHED
 *   surface — `@flue/runtime` (+`/node`), `@flue/sdk`, the `flue` CLI — and NEVER imports a Flue
 *   internal, never reaches pi-ai directly (Flue's transitive engine), and never leaks a Flue type into
 *   a `@ever-zero/core` / `@ever-zero/kernel` / `@ever-zero/runtime` surface. This guards the no-vendor-leak invariant
 *   by statically scanning every source module's import specifiers.
 *
 * Pure static scan — no Flue toolchain, creds-free. RED until the source is implemented (any forbidden
 *   import added during impl trips this immediately).
 */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { globSync } from "node:fs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, "..", "src");

/** Every source module under src/ (recursive). */
function srcFiles(): string[] {
  return globSync("**/*.ts", { cwd: SRC }).map((rel) => join(SRC, rel));
}

/** Extract bare module specifiers from `import ... from "x"` / `import("x")` / `from "x"`. */
function importSpecifiers(text: string): string[] {
  const out: string[] = [];
  const re = /(?:import\s[^'"]*?from|import|export\s[^'"]*?from)\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const spec = m[1] ?? m[2];
    if (spec) out.push(spec);
  }
  return out;
}

const ALLOWED_FLUE = new Set(["@flue/runtime", "@flue/runtime/node", "@flue/sdk", "flue"]);

describe("no-vendor-leak — only Flue's published surface, no internals, no pi-ai", () => {
  it("imports no Flue internal, no @flue/* beyond the published packages", () => {
    for (const file of srcFiles()) {
      const text = readFileSync(file, "utf8");
      for (const spec of importSpecifiers(text)) {
        if (spec.startsWith("@flue/") || spec === "flue" || spec.startsWith("flue/")) {
          expect(ALLOWED_FLUE.has(spec)).toBe(true);
        }
      }
    }
  });

  it("never imports pi-ai (or pi-agent-core) directly — Flue's transitive engine", () => {
    for (const file of srcFiles()) {
      const text = readFileSync(file, "utf8");
      for (const spec of importSpecifiers(text)) {
        expect(spec).not.toMatch(/pi-ai|pi-agent|earendil/i);
      }
    }
  });

  it("never imports a model SDK / AI gateway (the model leg is pi-ai's string model)", () => {
    for (const file of srcFiles()) {
      const text = readFileSync(file, "utf8");
      for (const spec of importSpecifiers(text)) {
        expect(spec).not.toMatch(/^@ai-sdk\/|^ai$|^ai\/|^openai$|^@anthropic-ai\//);
      }
    }
  });

  it("does not re-export a Flue type into the @ever-zero/core/kernel/runtime surface (one-way edge)", () => {
    // The plugin DEPENDS on @ever-zero/core/@ever-zero/plugin; it must never make a @ever-zero/* module import @flue/*.
    // Statically: no source file both imports from @ever-zero/core/kernel/runtime AND re-exports a @flue symbol.
    for (const file of srcFiles()) {
      const text = readFileSync(file, "utf8");
      const reExportsFlue = /export\s+(?:type\s+)?\{[^}]*\}\s+from\s+["']@flue\//.test(text);
      expect(reExportsFlue).toBe(false);
    }
  });
});
