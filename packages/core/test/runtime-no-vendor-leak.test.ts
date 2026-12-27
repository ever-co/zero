/**
 * No-vendor-leak / core-purity guard for the 035 runtime seam (T036; NFR-005, Principle 8).
 * @ever-zero/core · packages/core/test/runtime-no-vendor-leak.test.ts
 *
 * The whole point of placing `RuntimeProvider` in `@ever-zero/core` is to keep the runtime seam
 * VENDOR-AGNOSTIC: the contract must describe what ANY runtime satisfies without naming, importing,
 * or depending on a single concrete guest runtime, model SDK, agent framework, or runtime plugin
 * (Decision 2 / NFR-005). This guard pins that two ways:
 *
 *   1. SOURCE — every `@ever-zero/core/src/runtime/*` file (the contract + capabilities/session/artifacts
 *      + the native default) imports ONLY relative core modules + node builtins; it pulls in NO guest
 *      runtime, model SDK, agent framework, retrieval/decode engine, git lib, schema validator, or
 *      `@ever-zero/*` plugin/runtime package. The native default wraps the EXISTING `AgentProvider` it is
 *      handed — it imports no engine of its own.
 *   2. PACKAGE — `@ever-zero/core`'s package.json declares NO dependency (dep/peer/dev/optional) on any
 *      runtime plugin (`@ever-zero/runtime-native`, `@ever-zero/plugin-runtime-*`, `ever-plugin-runtime-*`, the
 *      runtime pipeline package `@ever-zero/runtime`, the kernel, …) — the contract owner depends on no
 *      consumer of the seam (Principle 8: the core is swapped INTO, never coupled to a plugin).
 *
 * Written as a static scan (mirrors `edge-and-boundary.test.ts` / the kernel `boundary.test.ts`) so a
 * future edit that grows a vendor/runtime coupling fails loudly here. Creds-free, deterministic.
 */

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const RUNTIME_SRC_DIR = join(HERE, "..", "src", "runtime");
const PKG_JSON = join(HERE, "..", "package.json");

/** Recursively collect every .ts file under a directory. */
function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...collectTsFiles(full));
    else if (entry.endsWith(".ts")) out.push(full);
  }
  return out;
}

/** Extract the module specifiers of every static `import ... from "x"` / `export ... from "x"`. */
function importSpecifiers(source: string): string[] {
  const specs: string[] = [];
  const re = /(?:import|export)[\s\S]*?from\s*["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) specs.push(m[1]!);
  return specs;
}

const FILES = collectTsFiles(RUNTIME_SRC_DIR);

describe("T036 · the RuntimeProvider contract imports no guest-runtime / vendor type (NFR-005)", () => {
  // Concrete guest runtimes, model SDKs, agent frameworks, retrieval/decode engines, git libs, and
  // schema validators — the same categories the core/kernel boundary tests deny, plus runtime-plugin
  // naming conventions a guest runtime would arrive under (Out of Scope of THIS feature).
  const FORBIDDEN = [
    // guest-runtime plugin naming conventions (Decision 3 / Out of Scope — each PROVIDES this seam)
    "@ever-zero/runtime-native",
    "@ever-zero/plugin-runtime-",
    "ever-plugin-runtime-",
    "@ever-zero/runtime", // the request-pipeline package — a CONSUMER of the seam, never a core import
    "@ever-zero/kernel", // the resolver — a consumer; core must not import it
    // model SDKs / agent frameworks
    "openai",
    "@anthropic-ai/sdk",
    "ai", // Vercel AI SDK
    "@ai-sdk/",
    "langchain",
    "@langchain/",
    "langgraph",
    "llamaindex",
    "mastra",
    "@mastra/",
    "ollama",
    // schema validators
    "zod",
    "valibot",
    "arktype",
    // decode engines
    "xgrammar",
    "llguidance",
    "outlines",
    "vllm",
    // retrieval / vector DBs
    "pinecone",
    "@pinecone-database/",
    "weaviate",
    "chromadb",
    "qdrant",
    // git libs
    "simple-git",
    "isomorphic-git",
    "nodegit",
  ];

  it("collects the runtime seam src tree to scan (sanity: contract + capabilities/session/artifacts + native)", () => {
    // runtime-provider, capabilities, session, artifacts, native-runtime, index — at least 5 modules.
    expect(FILES.length).toBeGreaterThanOrEqual(5);
  });

  it("no runtime-seam src file imports a guest-runtime / vendor / runtime-plugin module", () => {
    const violations: string[] = [];
    for (const file of FILES) {
      for (const spec of importSpecifiers(readFileSync(file, "utf8"))) {
        if (FORBIDDEN.some((f) => spec === f || spec.startsWith(f))) {
          violations.push(`${file} → ${spec}`);
        }
      }
    }
    expect(violations, `forbidden runtime/vendor imports:\n${violations.join("\n")}`).toEqual([]);
  });

  it("every runtime-seam import is relative or a node builtin (no external coupling at all)", () => {
    // The runtime seam is pure types over the EXISTING `@ever-zero/core` agent/output contracts, which it
    // reaches by RELATIVE import (e.g. `../agent/agent-provider.js`). It introduces no new external.
    const external = new Set<string>();
    for (const file of FILES) {
      for (const spec of importSpecifiers(readFileSync(file, "utf8"))) {
        const isRelative = spec.startsWith(".") || spec.startsWith("/");
        const isNodeBuiltin = spec.startsWith("node:");
        if (!isRelative && !isNodeBuiltin) external.add(spec);
      }
    }
    expect(
      [...external].sort(),
      `runtime seam grew an external import: ${[...external].join(", ")}`,
    ).toEqual([]);
  });

  it("the native default imports the AgentProvider it WRAPS (a core type), never an engine of its own", () => {
    const native = FILES.find((f) => f.endsWith("native-runtime.ts"));
    expect(native, "native-runtime.ts must exist in the runtime seam").toBeDefined();
    const specs = importSpecifiers(readFileSync(native!, "utf8"));
    // It type-imports the existing core AgentProvider + sibling seam types — all relative.
    expect(specs.some((s) => s.includes("agent/agent-provider"))).toBe(true);
    expect(specs.every((s) => s.startsWith(".") || s.startsWith("node:"))).toBe(true);
  });
});

describe("T036 · @ever-zero/core depends on no runtime plugin (Principle 8: swapped INTO, not coupled)", () => {
  const pkg = JSON.parse(readFileSync(PKG_JSON, "utf8")) as {
    name: string;
    dependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
  };

  /** Any dependency whose NAME marks it a runtime plugin / seam consumer the core must not depend on. */
  function isRuntimePluginDep(name: string): boolean {
    return (
      name === "@ever-zero/runtime-native" ||
      name === "@ever-zero/runtime" ||
      name === "@ever-zero/kernel" ||
      name.startsWith("@ever-zero/plugin-runtime-") ||
      name.startsWith("ever-plugin-runtime-")
    );
  }

  it("is the @ever-zero/core package (sanity)", () => {
    expect(pkg.name).toBe("@ever-zero/core");
  });

  it("declares no runtime plugin / seam-consumer in any dependency bucket", () => {
    const buckets = {
      dependencies: pkg.dependencies ?? {},
      peerDependencies: pkg.peerDependencies ?? {},
      devDependencies: pkg.devDependencies ?? {},
      optionalDependencies: pkg.optionalDependencies ?? {},
    } as const;

    const offenders: string[] = [];
    for (const [bucket, deps] of Object.entries(buckets)) {
      for (const name of Object.keys(deps)) {
        if (isRuntimePluginDep(name)) offenders.push(`${bucket}: ${name}`);
      }
    }
    expect(
      offenders,
      `@ever-zero/core must not depend on a runtime plugin / consumer:\n${offenders.join("\n")}`,
    ).toEqual([]);
  });

  it("its only @ever-zero/* dependency is the peer token factory @ever-zero/plugin (no upward coupling)", () => {
    const allEverDeps = [
      ...Object.keys(pkg.dependencies ?? {}),
      ...Object.keys(pkg.peerDependencies ?? {}),
      ...Object.keys(pkg.devDependencies ?? {}),
      ...Object.keys(pkg.optionalDependencies ?? {}),
    ].filter((n) => n.startsWith("@ever-zero/"));
    // Dedup, sort. The ONLY @ever-zero dependency core may carry is @ever-zero/plugin (the token factory, a peer).
    expect([...new Set(allEverDeps)].sort()).toEqual(["@ever-zero/plugin"]);
  });
});
