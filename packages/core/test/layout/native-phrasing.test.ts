/**
 * T046 — native-phrasing / vendor-free guard for the layout-recognition seam
 * (036-agent-layout-recognition; NATIVE spec => GENERIC phrasing, no product names).
 * @ever-zero/core · packages/core/test/layout/native-phrasing.test.ts
 *
 * 036 is a NATIVE spec, so its public surface is GENERIC: the `onramp/layout/*` modules must name
 * no external model vendor and no external agent framework, neither in their imports nor in their
 * public symbols / JSDoc. This guardrail asserts both (NFR-002, CON-002; Constitution Principle 8 —
 * @ever-zero/core is vendor-free interface types only, so it cannot import a model SDK or an external
 * framework anyway; this test locks that in over the layout subtree specifically).
 *
 * Pure / offline / creds-free: it only reads the layout source files off disk as text and scans
 * them — no network, no live model, no secrets.
 */

import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const LAYOUT_SRC = join(HERE, "..", "..", "src", "onramp", "layout");

/** Every `*.ts` source file under `onramp/layout/` (the public layout surface). */
function layoutSourceFiles(): string[] {
  return readdirSync(LAYOUT_SRC)
    .filter((name) => name.endsWith(".ts"))
    .map((name) => join(LAYOUT_SRC, name));
}

// External model vendors / agent frameworks the GENERIC native surface must never name. Matched
// case-insensitively as whole-ish tokens. (We deliberately do NOT list generic words like "agent"
// or "runtime" — those are native vocabulary.)
const FORBIDDEN_PRODUCTS = [
  "openai",
  "anthropic",
  "claude",
  "gpt-",
  "gemini",
  "vercel",
  "langchain",
  "llamaindex",
  "crewai",
  "autogen",
  "openrouter",
  "ollama",
  "mistral",
  "cohere",
  "bedrock",
];

// Import specifiers that would pull in a model SDK / external framework (vendor-free violation).
const FORBIDDEN_IMPORT_RE = /\bfrom\s+["'](?!\.|node:)([^"']+)["']/g;
const ALLOWED_BARE_IMPORTS = new Set<string>([
  // @ever-zero/* internal packages are allowed; the layout subtree imports none today, but if it ever
  // type-imports from a sibling @ever-zero package that is still native + vendor-free.
]);

describe("T046 · the layout seam is native + vendor-free (generic phrasing, no product names)", () => {
  const files = layoutSourceFiles();

  it("there is at least one layout source file to guard", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it("no layout source names an external model vendor / agent framework (symbols or JSDoc)", () => {
    const offenders: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, "utf8").toLowerCase();
      for (const product of FORBIDDEN_PRODUCTS) {
        if (text.includes(product)) {
          offenders.push(`${file}: contains forbidden product token "${product}"`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("no layout source imports a model SDK / external framework (only relative + node: + @ever-zero/*)", () => {
    const offenders: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(FORBIDDEN_IMPORT_RE)) {
        const spec = match[1] ?? "";
        const pkg = spec.startsWith("@")
          ? spec.split("/").slice(0, 2).join("/")
          : spec.split("/")[0]!;
        const ok = pkg.startsWith("@ever-zero/") || ALLOWED_BARE_IMPORTS.has(pkg);
        if (!ok) offenders.push(`${file}: imports external package "${spec}"`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("no layout source imports node:fs / node:path at runtime (IO-free core, Principle 8)", () => {
    const offenders: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      // Only flag actual import statements; doc-comment mentions of node:fs are fine.
      const importRe = /^\s*import\b[^\n]*\bfrom\s+["']node:(fs|path)["']/gm;
      if (importRe.test(text)) offenders.push(`${file}: imports node:fs/node:path (IO not allowed in core)`);
    }
    expect(offenders).toEqual([]);
  });
});
