/**
 * @ever-zero/client · U3 (Phase B) — dependency-graph hygiene guard (NFR-002/NFR-005, P12).
 *
 * Feature: 040-client-sdk (T014). The client is a thin, transport-only consumer: its dependency
 * graph carries NO model SDK, NO agent framework, NO AI gateway, NO HTTP-client library — it speaks
 * the deployment's stable served surfaces over the platform transport only. It imports @ever-zero/core as
 * TYPES ONLY (`import type` — Output/Delta/Untrusted are wire types, never a runtime edge). This is a
 * static guard over package.json + the src tree; it needs no network and no build.
 */

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = join(here, "..");
const srcDir = join(pkgRoot, "src");

interface PackageJson {
  readonly dependencies?: Record<string, string>;
  readonly peerDependencies?: Record<string, string>;
  readonly optionalDependencies?: Record<string, string>;
}

function readPkg(): PackageJson {
  return JSON.parse(readFileSync(join(pkgRoot, "package.json"), "utf8")) as PackageJson;
}

function listTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...listTsFiles(full));
    else if (entry.endsWith(".ts")) out.push(full);
  }
  return out;
}

/** Substrings that would indicate a model SDK / agent framework / AI gateway / HTTP client crept in. */
const FORBIDDEN = [
  "openai",
  "@anthropic-ai",
  "anthropic",
  "ai-sdk",
  "@ai-sdk",
  "langchain",
  "llamaindex",
  "@ever-zero/runtime",
  "@ever-zero/kernel",
  "axios",
  "node-fetch",
  "got",
  "undici",
];

describe("dependency-graph hygiene (NFR-002, NFR-005)", () => {
  it("declares no model SDK / agent framework / AI gateway / HTTP-client dependency", () => {
    const pkg = readPkg();
    const all = {
      ...pkg.dependencies,
      ...pkg.peerDependencies,
      ...pkg.optionalDependencies,
    };
    const names = Object.keys(all);
    for (const forbidden of FORBIDDEN) {
      expect(names.some((n) => n.includes(forbidden))).toBe(false);
    }
  });

  it("depends only on @ever-zero/core, @ever-zero/plugin and @standard-schema/spec", () => {
    const pkg = readPkg();
    expect(Object.keys(pkg.dependencies ?? {}).sort()).toEqual([
      "@ever-zero/core",
      "@ever-zero/plugin",
      "@standard-schema/spec",
    ]);
  });
});

describe("@ever-zero/core is imported TYPES ONLY (P12)", () => {
  it("every src import of @ever-zero/core uses `import type`", () => {
    const files = listTsFiles(srcDir);
    expect(files.length).toBeGreaterThan(0);
    const offenders: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      // A value import of @ever-zero/core is: `import { ... } from "@ever-zero/core"` WITHOUT a leading `type`.
      const valueImport = /import\s+(?!type\b)[^;]*?from\s+["']@ever-zero\/core["']/g;
      if (valueImport.test(text)) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });
});
