/**
 * Two things the parameterised conformance suite leaves as `it.todo`/implicit:
 *
 *  1. A6 (stream-abort edge case, open clarification C1): a stream cancelled via `opts.signal`
 *     must NOT emit a `{kind:"final"}` the runtime could mistake for completion — it surfaces
 *     termination distinctly (here: stops emitting / throws). We pin this against a fake agent
 *     that actually honours the signal, so the invariant is GREEN rather than merely deferred.
 *     (The governance-pending EXACT wording stays an `it.todo` in conformance.ts.)
 *
 *  2. D4s / FR-016 dependency boundary: NO `@ever-zero/core` source file may import a concrete model
 *     SDK, agent framework, retrieval engine, or decode engine. We assert this by statically
 *     scanning the real `src/` tree — a meaningful guard against the core ever growing a vendor
 *     dependency. The ONLY external import allowed is the peer `@ever-zero/plugin` token factory.
 *
 * @ever-zero/core · packages/core/test/edge-and-boundary.test.ts
 */

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import type {
  AgentProvider,
  Prompt,
  GenOpts,
  Delta,
  Output,
} from "../src/index.js";
import { makeOutput, partial, final, isFinal } from "../src/index.js";
import { fakeSchema } from "./fakes.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC_DIR = join(HERE, "..", "src");

// ---------------------------------------------------------------------------
// A6 — stream-abort edge case (open clarification C1).
// ---------------------------------------------------------------------------

/**
 * A fake AgentProvider whose `stream` polls `opts.signal` and, on abort, STOPS without ever
 * yielding a `final` — surfacing termination distinctly from completion (Edge case; C1/A6).
 * This is one valid resolution of C1 (discard partials, no final); the governance-pinned exact
 * behaviour remains the `it.todo` in conformance.ts.
 */
function makeAbortAwareAgent(): AgentProvider {
  function out(): Output {
    return makeOutput({
      plan: { type: "Probe", props: {}, children: [] },
      schema: fakeSchema,
    });
  }
  return {
    async generate(_p: Prompt, _o?: GenOpts): Promise<Output> {
      return out();
    },
    async *stream(_p: Prompt, o?: GenOpts): AsyncIterable<Delta> {
      // emit a couple of partials, checking the signal before each step
      for (let i = 0; i < 3; i++) {
        if (o?.signal?.aborted) return; // abort BEFORE any final → distinct termination
        yield partial({ step: i });
      }
      if (o?.signal?.aborted) return;
      yield final(out());
    },
  };
}

describe("A6: stream abort surfaces termination distinctly (Edge case / C1)", () => {
  it("a stream aborted before completion yields NO final delta", async () => {
    const agent = makeAbortAwareAgent();
    const controller = new AbortController();
    const deltas: Delta[] = [];

    for await (const d of agent.stream({ intent: {} }, { signal: controller.signal })) {
      deltas.push(d);
      controller.abort(); // abort after the first partial
    }

    expect(deltas.some(isFinal)).toBe(false);
    // The runtime got only partials it can safely discard — never a mistaken "completion".
    expect(deltas.every((d) => d.kind === "partial")).toBe(true);
  });

  it("an UNaborted stream still terminates in exactly one final (control case)", async () => {
    const agent = makeAbortAwareAgent();
    const deltas: Delta[] = [];
    for await (const d of agent.stream({ intent: {} })) deltas.push(d);

    const finals = deltas.filter(isFinal);
    expect(finals.length).toBe(1);
    expect(isFinal(deltas[deltas.length - 1]!)).toBe(true);
  });

  it("an already-aborted signal yields no deltas at all (never a phantom final)", async () => {
    const agent = makeAbortAwareAgent();
    const pre = new AbortController();
    pre.abort();
    const deltas: Delta[] = [];
    for await (const d of agent.stream({ intent: {} }, { signal: pre.signal })) {
      deltas.push(d);
    }
    expect(deltas.length).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// D4s / FR-016 — dependency boundary: the core imports NO concrete vendor.
// ---------------------------------------------------------------------------

/** Recursively collect every .ts file under a directory. */
function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    // Colocated `__tests__/` suites (e.g. the 039 governance slice) are NOT shipped source — they
    // legitimately import vitest — so the vendor-boundary scan skips them, exactly as the build
    // tsconfig excludes `src/**/__tests__/**`. Likewise skip stray `*.test.ts`/`*.test-d.ts` files.
    if (entry === "__tests__") continue;
    if (entry.endsWith(".test.ts") || entry.endsWith(".test-d.ts")) continue;
    if (statSync(full).isDirectory()) out.push(...collectTsFiles(full));
    else if (entry.endsWith(".ts")) out.push(full);
  }
  return out;
}

/**
 * Strip block + line comments so JSDoc prose that merely MENTIONS an `import ... from "..."`
 * specifier (e.g. a file header documenting the public subpath) is never mistaken for a real
 * import. Conservative: it does not parse strings, only removes comment spans.
 */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

/**
 * Extract the module specifiers of every static `import ... from "x"` / `export ... from "x"`.
 * The `import`/`export` keyword must begin a statement (start of a line, modulo indentation) and
 * the clause must not span a statement terminator or an intervening quote — so a vendored JSON/data
 * STRING that happens to contain the bytes `"from", "x"` (or any non-statement `from "y"`) is not a
 * false positive. Comments are stripped first. Real imports are matched unchanged.
 */
function importSpecifiers(source: string): string[] {
  const specs: string[] = [];
  const re = /^[ \t]*(?:import|export)\b[^;"'`]*?\bfrom\s*["']([^"']+)["']/gm;
  let m: RegExpExecArray | null;
  const cleaned = stripComments(source);
  while ((m = re.exec(cleaned)) !== null) specs.push(m[1]!);
  return specs;
}

describe("D4s / FR-016: @ever-zero/core imports no concrete vendor/framework/engine", () => {
  // A representative deny-list of model SDKs, agent frameworks, retrieval & decode engines.
  const FORBIDDEN = [
    "openai",
    "@anthropic-ai/sdk",
    "ai", // Vercel AI SDK
    "@ai-sdk/",
    "langchain",
    "@langchain/",
    "langgraph",
    "@langchain/langgraph",
    "llamaindex",
    "mastra",
    "@mastra/",
    "ollama",
    "zod",
    "valibot",
    "arktype",
    "xgrammar",
    "llguidance",
    "outlines",
    "vllm",
    "pinecone",
    "@pinecone-database/",
    "weaviate",
    "chromadb",
    "qdrant",
    "simple-git",
    "isomorphic-git",
    "nodegit",
  ];

  const files = collectTsFiles(SRC_DIR);

  it("collects a non-empty src tree to scan (sanity)", () => {
    expect(files.length).toBeGreaterThan(5);
  });

  it("no src file imports a forbidden vendor module", () => {
    const violations: string[] = [];
    for (const file of files) {
      const specs = importSpecifiers(readFileSync(file, "utf8"));
      for (const spec of specs) {
        if (FORBIDDEN.some((f) => spec === f || spec.startsWith(f))) {
          violations.push(`${file} → ${spec}`);
        }
      }
    }
    expect(violations, `forbidden imports found:\n${violations.join("\n")}`).toEqual([]);
  });

  it("the ONLY non-relative import in src is the peer @ever-zero/plugin (token factory)", () => {
    const external = new Set<string>();
    for (const file of files) {
      for (const spec of importSpecifiers(readFileSync(file, "utf8"))) {
        const isRelative = spec.startsWith(".") || spec.startsWith("/");
        const isNodeBuiltin = spec.startsWith("node:");
        if (!isRelative && !isNodeBuiltin) external.add(spec);
      }
    }
    // Peer token factory only; nothing else. (@standard-schema/spec is vendored as TYPES, not imported.)
    expect([...external].sort()).toEqual(["@ever-zero/plugin"]);
  });
});
