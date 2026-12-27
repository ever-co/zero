/**
 * T049 (038-channels) — final no-vendor / no-product-dependency audit over the @ever-zero/core channel contract.
 * @ever-zero/core · packages/core/test/channels-no-vendor.test.ts
 *
 * The whole point of placing the inbound-channel CONTRACT in @ever-zero/core is to keep the seam pure: the
 * published shapes describe what ANY channel provider satisfies WITHOUT naming, importing, or depending
 * on a messaging-product SDK, a guest runtime, a gate IMPLEMENTATION (016 owns that), or a
 * durable-execution backend (035 owns that). The bridge + the concrete kinds live in @ever-zero/runtime; the
 * gate stays in 016. This guard pins that two ways (mirrors runtime-no-vendor-leak.test.ts):
 *
 *   1. SOURCE — every `@ever-zero/core/src/channels/*` file imports ONLY relative core modules + node
 *      builtins; it pulls in NO messaging product, model SDK, agent/guest runtime, gate impl, durable
 *      backend, schema validator, web framework, or `@ever-zero/*` consumer package. The contract is pure
 *      types over the EXISTING `Untrusted<T>` / `Output` (reached by relative import).
 *   2. PACKAGE — @ever-zero/core's package.json adds NO dependency for channels: the channel contract rides
 *      the pre-existing dependency set (only `@standard-schema/spec`), with `@ever-zero/plugin` the single
 *      peer (Principle 8 — the core is swapped INTO, never coupled to a consumer / a product).
 *
 * Creds-free / offline-deterministic: a static scan over the bytes. CON-001/CON-002, NFR-002/NFR-009.
 */

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const CHANNELS_SRC_DIR = join(HERE, "..", "src", "channels");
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

/**
 * Extract the module specifiers of every static `import ... from "x"` / `export ... from "x"` AND every
 * bare side-effect `import "x"` (a side-effect import of a vendor is still a coupling, so it must be
 * caught too).
 */
function importSpecifiers(source: string): string[] {
  const specs: string[] = [];
  const fromRe = /(?:import|export)[\s\S]*?from\s*["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = fromRe.exec(source)) !== null) specs.push(m[1]!);
  // Bare side-effect imports: `import "x";` (no `from`).
  const bareRe = /^\s*import\s+["']([^"']+)["']\s*;?\s*$/gm;
  while ((m = bareRe.exec(source)) !== null) specs.push(m[1]!);
  return specs;
}

const FILES = collectTsFiles(CHANNELS_SRC_DIR);

describe("T049 · the @ever-zero/core channel contract imports no vendor / product / consumer (NFR-002/NFR-009)", () => {
  // Messaging products, guest runtimes / agent frameworks, gate impls, durable backends, web
  // frameworks, schema validators, and consumer packages the contract owner must NOT pull in.
  const FORBIDDEN = [
    // messaging products
    "slack", "discord", "telegram", "whatsapp", "twilio", "@slack/", "discord.js",
    // guest runtimes / agent frameworks
    "langchain", "@langchain/", "langgraph", "llamaindex", "mastra", "@mastra/",
    // model SDKs
    "openai", "@anthropic-ai/sdk", "ai", "@ai-sdk/", "ollama",
    // schema validators (the contract is pure TS, no runtime validator)
    "zod", "valibot", "arktype",
    // web frameworks (kinds are structural over `req: unknown`; the contract names no framework)
    "h3", "nitropack", "express", "fastify", "next",
    // consumers of the seam (Principle 8: swapped INTO, never coupled)
    "@ever-zero/runtime", "@ever-zero/kernel", "@ever-zero/plugin-runtime-", "ever-plugin-runtime-",
  ];

  it("collects the @ever-zero/core channels src tree to scan (sanity: at least the 8 contract modules)", () => {
    expect(FILES.length).toBeGreaterThanOrEqual(8);
  });

  it("no channel-contract src file imports a vendor / product / consumer module", () => {
    const violations: string[] = [];
    for (const file of FILES) {
      for (const spec of importSpecifiers(readFileSync(file, "utf8"))) {
        if (FORBIDDEN.some((f) => spec === f || spec.startsWith(f))) {
          violations.push(`${file} → ${spec}`);
        }
      }
    }
    expect(violations, `forbidden channel-contract imports:\n${violations.join("\n")}`).toEqual([]);
  });

  it("every channel-contract import is relative or a node builtin (no external coupling at all)", () => {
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
      `the channel contract grew an external import: ${[...external].join(", ")}`,
    ).toEqual([]);
  });

  it("the channel contract reaches ONLY the existing Untrusted / Output core primitives (relative)", () => {
    // The brand alias type-imports `../untrusted.js`; the kind/bridge type-import `../agent/output.js`.
    // Nothing imports an AgentProvider IMPLEMENTATION, a gate impl, or a durable backend — types only.
    const allSpecs = FILES.flatMap((f) => importSpecifiers(readFileSync(f, "utf8")));
    expect(allSpecs.some((s) => s.includes("untrusted"))).toBe(true);
    expect(allSpecs.some((s) => s.includes("agent/output"))).toBe(true);
    // No core-internal gate / policy IMPLEMENTATION module is reached by the contract (016 owns the gate).
    expect(allSpecs.some((s) => /policy|gate-impl|sandbox/.test(s))).toBe(false);
  });
});

describe("T049 · @ever-zero/core adds no channel dependency (the contract rides the existing dep set)", () => {
  const pkg = JSON.parse(readFileSync(PKG_JSON, "utf8")) as {
    name: string;
    dependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
  };

  it("is the @ever-zero/core package (sanity)", () => {
    expect(pkg.name).toBe("@ever-zero/core");
  });

  it("its runtime dependencies are exactly the pre-existing set (no messaging / runtime / framework dep)", () => {
    // The channel contract is pure types over `Untrusted<T>` / `Output`; it adds NO runtime dependency.
    expect(pkg.dependencies ?? {}).toEqual({ "@standard-schema/spec": "^1.0.0" });
  });

  it("its only @ever-zero/* dependency anywhere is the peer token factory @ever-zero/plugin (no consumer coupling)", () => {
    const allEverDeps = [
      ...Object.keys(pkg.dependencies ?? {}),
      ...Object.keys(pkg.peerDependencies ?? {}),
      ...Object.keys(pkg.devDependencies ?? {}),
      ...Object.keys(pkg.optionalDependencies ?? {}),
    ].filter((n) => n.startsWith("@ever-zero/"));
    expect([...new Set(allEverDeps)].sort()).toEqual(["@ever-zero/plugin"]);
  });
});
