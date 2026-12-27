/**
 * No-vendor-leak / single-import-site guardrail (NFR-009, NFR-004, FR-002, Principle 8; T040/T051).
 *
 * The vendor edge (`ai` / `@ai-sdk/*`) is the whole reason this plugin exists — but it MUST stay
 * INSIDE this package and never cross the public `AgentProvider` signature. This is the dedicated
 * import-boundary audit T051 scopes: a static scan of the src tree asserting (a) `ai` / `@ai-sdk`
 * are imported ONLY in the small set of edge files (agent/gateway/output/tool-loop/memory-tool), and
 * (b) the public barrel (`index.ts`) never re-exports a vendor module (`… from "ai"`), so a consumer
 * of this package never transitively binds the vendor through our surface. The contract a consumer
 * sees is `@ever-zero/core`'s vendor-free `AgentProvider` / `Output` / `Delta`, not an AI-SDK type.
 */

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC_DIR = join(HERE, "..", "src");

/** Recursively collect every .ts file under src. */
function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...collectTsFiles(full));
    else if (entry.endsWith(".ts")) out.push(full);
  }
  return out;
}

/** The module specifiers of every static import/export … from "x" (comment-safe enough for this scan). */
function importSpecifiers(source: string): string[] {
  const specs: string[] = [];
  const re = /(?:import|export)\b[^;]*?\bfrom\s*["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) specs.push(m[1]!);
  return specs;
}

/** Is this specifier the AI SDK vendor edge? (`ai` itself or any `@ai-sdk/*` package.) */
function isVendorEdge(spec: string): boolean {
  return spec === "ai" || spec.startsWith("@ai-sdk/") || spec === "@ai-sdk/openai-compatible";
}

const FILES = collectTsFiles(SRC_DIR);
const rel = (f: string) => relative(SRC_DIR, f).replace(/\\/g, "/");

// The ONLY files permitted to touch the vendor edge — the localized adapter surface (T040 as-built).
const ALLOWED_EDGE = new Set([
  "agent.ts",
  "gateway.ts",
  "output.ts",
  "tool-loop.ts",
  "memory-tool.ts",
]);

describe("NFR-009 · single vendor edge: `ai`/@ai-sdk imported only inside the adapter files", () => {
  it("scans a non-empty src tree (sanity)", () => {
    expect(FILES.length).toBeGreaterThan(5);
  });

  it("no src file OUTSIDE the allowed edge imports the AI SDK vendor", () => {
    const offenders: string[] = [];
    for (const file of FILES) {
      const name = rel(file);
      if (ALLOWED_EDGE.has(name)) continue;
      for (const spec of importSpecifiers(readFileSync(file, "utf8"))) {
        if (isVendorEdge(spec)) offenders.push(`${name}: imports "${spec}"`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("the vendor edge IS present where expected (the scan is not vacuously green)", () => {
    // agent.ts + gateway.ts must actually import the SDK — otherwise the guard proves nothing.
    const agent = readFileSync(join(SRC_DIR, "agent.ts"), "utf8");
    const gateway = readFileSync(join(SRC_DIR, "gateway.ts"), "utf8");
    expect(importSpecifiers(agent).some(isVendorEdge)).toBe(true);
    expect(importSpecifiers(gateway).some(isVendorEdge)).toBe(true);
  });
});

describe("NFR-004 · the public barrel never re-exports the vendor across the signature", () => {
  it("index.ts has no `export … from \"ai\"` / `@ai-sdk` re-export", () => {
    const index = readFileSync(join(SRC_DIR, "index.ts"), "utf8");
    const reExportRe = /export\b[^;]*?\bfrom\s*["']([^"']+)["']/g;
    const leaked: string[] = [];
    let m: RegExpExecArray | null;
    while ((m = reExportRe.exec(index)) !== null) {
      if (isVendorEdge(m[1]!)) leaked.push(m[1]!);
    }
    expect(leaked).toEqual([]);
  });

  it("tokens.ts (the seam a consumer binds) imports only @ever-zero/core — no vendor type", () => {
    const tokens = readFileSync(join(SRC_DIR, "tokens.ts"), "utf8");
    for (const spec of importSpecifiers(tokens)) {
      expect(isVendorEdge(spec)).toBe(false);
    }
  });
});
