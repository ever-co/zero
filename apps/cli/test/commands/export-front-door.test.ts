/**
 * T032 (042-cli-agent-verbs, Phase E — polish/guards) — `0 export` is a PURE FRONT DOOR to 037; it
 * owns NO generation logic (FR-001; NFR-001; Principle 1/5/6).
 *
 *   - the export command + the thin-ops module contain NO generation/templating/transpile/AI logic
 *     (no codegen imports, no template engine, no transpiler, no model/AI-SDK call);
 *   - every artifact the report carries originates SOLELY from the (fake) 037 driver — `runExport`
 *     copies the driver's batch verbatim and never appends/synthesizes an artifact of its own;
 *   - the strategy split (deterministic/ai/copy) + the gate verdict come SOLELY from the driver.
 *
 * Creds-free / offline-deterministic against the scripted fake 037 driver (T004). Native-generic.
 */

import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { runExport } from "../../src/ops/agent-verbs.js";
import { makeFakeMaterializeDriver, makeFakeResolution, FAKE_EXPORT_TARGET } from "../fakes.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, "..", "..", "src");

/** Module specifiers that would betray the verb owning generation/transpile/AI machinery. */
const FORBIDDEN_IMPORTS = [
  "@ever-zero/runtime", // the generation engine — the front door must never import it
  "@ever-zero/plugin", // the seam tokens — resolution happens in the kernel, not the verb
  "typescript", // a transpiler
  "@babel/", // a transpiler
  "esbuild", // a bundler/transpiler
  "ai", // the AI SDK
  "openai", // a model client
  "@anthropic", // a model client
  "handlebars", // a template engine
  "ejs", // a template engine
  "nunjucks", // a template engine
];

/** Identifier-shaped tokens that would betray inline codegen/templating/AI logic in the verb. */
const FORBIDDEN_TOKENS = [
  /\bgenerateText\b/,
  /\bstreamText\b/,
  /\btranspile\b/,
  /\bcompile(?:Template|Source)\b/,
  /\brenderTemplate\b/,
  /\bnew\s+Function\b/,
];

async function importsOf(file: string): Promise<string[]> {
  const src = await readFile(file, "utf8");
  return [...src.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]!);
}

describe("0 export — front-door purity (T032, NFR-001)", () => {
  for (const rel of ["commands/export.ts", "ops/agent-verbs.ts"]) {
    it(`${rel} imports no generation/transpile/AI machinery`, async () => {
      const imports = await importsOf(path.join(SRC, rel));
      for (const bad of FORBIDDEN_IMPORTS) {
        const hit = imports.find((i) => i === bad || i.startsWith(bad));
        expect(hit, `${rel} imports '${hit}'`).toBeUndefined();
      }
    });

    it(`${rel} contains no inline codegen/templating/AI call`, async () => {
      const src = await readFile(path.join(SRC, rel), "utf8");
      for (const re of FORBIDDEN_TOKENS) {
        expect(re.test(src), `${rel} matches ${re}`).toBe(false);
      }
    });
  }

  it("every reported artifact originates SOLELY from the driver (the verb copies, never invents)", async () => {
    const driver = makeFakeMaterializeDriver();
    const fromDriver = driver.report();
    const result = await runExport(FAKE_EXPORT_TARGET, undefined, {
      driver,
      resolved: makeFakeResolution(),
    });
    const report = result.json!;
    // Same count, same paths, in the same order — no artifact appended/dropped/synthesized.
    expect(report.artifacts.length).toBe(fromDriver.artifacts.length);
    expect(report.artifacts.map((a) => a.path)).toEqual(fromDriver.artifacts.map((a) => a.path));
    // The strategy split + the gate verdict are the driver's, surfaced verbatim.
    expect(report.artifacts.map((a) => (a as { strategy?: string }).strategy)).toEqual(
      fromDriver.artifacts.map((a) => (a as { strategy?: string }).strategy),
    );
    expect(report.gated).toBe(fromDriver.gated);
  });

  it("with NO driver the verb fabricates nothing — it reports the dormant seam honestly", async () => {
    const result = await runExport(FAKE_EXPORT_TARGET, undefined, { resolved: makeFakeResolution() });
    expect(result.exitCode).not.toBe(0);
    expect((result.json as { code?: string }).code).toBe("provider-unresolved");
    // No fabricated artifact list on the failure envelope.
    expect((result.json as { artifacts?: unknown }).artifacts).toBeUndefined();
  });
});
