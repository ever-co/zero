/**
 * T030 — native-phrasing / no-product-attribution guard for the instruction layer
 * (041-agent-instructions; NATIVE spec => GENERIC phrasing, no product names; NFR-007).
 * @ever-zero/core · packages/core/test/instructions/no-product-attribution.test.ts
 *
 * 041 is a NATIVE spec, so its public surface is GENERIC: the `instructions/*` modules must name no
 * external model vendor and no external agent framework — neither in their imports nor in their
 * public symbols / JSDoc. The conventional filenames (SOUL.md/RULES.md/DUTIES.md/PROMPT.md/AGENTS.md/
 * .ever/instructions.md) are RECOGNIZED ALIASES only; they are NOT product names and are allowed.
 * Mirrors the 036 `test/layout/native-phrasing.test.ts` guardrail over the instruction subtree.
 *
 * Pure / offline / creds-free: it only reads the instruction source files off disk as text and scans
 * them — no network, no live model, no secrets.
 */

import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const INSTRUCTIONS_SRC = join(HERE, "..", "..", "src", "instructions");

/** Every `*.ts` source file under `src/instructions/` (the public instruction-layer surface). */
function instructionSourceFiles(): string[] {
  return readdirSync(INSTRUCTIONS_SRC)
    .filter((name) => name.endsWith(".ts"))
    .map((name) => join(INSTRUCTIONS_SRC, name));
}

// External model vendors / agent frameworks the GENERIC native surface must never name. Matched
// case-insensitively as whole-ish tokens. (We deliberately do NOT list generic words like "agent"
// or "runtime" — those are native vocabulary; nor the recognized filename aliases, which are allowed.)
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

describe("T030 · the instruction layer is native + vendor-free (no product attribution)", () => {
  const files = instructionSourceFiles();

  it("there is at least one instruction source file to guard", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it("no instruction source names an external model vendor / agent framework (symbols or JSDoc)", () => {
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

  it("no instruction source imports a model SDK / external framework (only relative + node: + @ever-zero/*)", () => {
    const offenders: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(FORBIDDEN_IMPORT_RE)) {
        const spec = match[1] ?? "";
        const pkg = spec.startsWith("@")
          ? spec.split("/").slice(0, 2).join("/")
          : spec.split("/")[0]!;
        if (!pkg.startsWith("@ever-zero/")) offenders.push(`${file}: imports external package "${spec}"`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("no instruction source imports node:fs / node:path at runtime (IO-free core, Principle 8)", () => {
    const offenders: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      const importRe = /^\s*import\b[^\n]*\bfrom\s+["']node:(fs|path)["']/gm;
      if (importRe.test(text)) {
        offenders.push(`${file}: imports node:fs/node:path (IO not allowed in core)`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
