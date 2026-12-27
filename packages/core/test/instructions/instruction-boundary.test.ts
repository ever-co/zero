/**
 * T033 — final boundary audit for the always-on native instruction layer (041-agent-instructions;
 * CON-001/CON-002, NFR-005, FR-013/FR-014). Native spec => generic phrasing only.
 * @ever-zero/core · packages/core/test/instructions/instruction-boundary.test.ts
 *
 * Inoculates the layer against scope creep + the recurring doc misnumbering. Asserts:
 *
 *   (a) The layer CONSUMES the 036 `ProjectLayoutRef` resolver for *where* files live — it imports
 *       the layout TYPES only and re-implements NO file discovery (no `glob`/`readdir`/`stat`/`exists`
 *       and no `node:fs`/`node:path` in `src/instructions/`). The spec docs say "035" but 035 is
 *       `AgentRuntimeRef`; the layout resolver shipped under 036 — this test pins the 036 (NOT 035)
 *       consumption so the misnumbering can never drive a wrong dependency.
 *
 *   (b) It PRODUCES only the instruction portion of `Prompt` — no new `AgentProvider` method, no new
 *       handler interface; the `AssemblyInputs` carry no grounding seam (instruction ≠ grounding).
 *
 *   (c) It adds NO pipeline code (003) — no `route`/`render`/`project`/`pipeline` orchestration verbs
 *       are exported from the instruction surface; it is a pure transform the pipeline calls.
 *
 *   (d) It enforces NO duty / segregation-of-duties / risk-tier (compliance) logic — `duties` is a
 *       recognized instruction ROLE (a slot for authored text), never an enforced policy here.
 *
 *   (e) NO vendor/plugin is baked into core — the instruction sources import only relative + `node:`
 *       + `@ever-zero/*` specifiers (re-asserted here independently of the T030 phrasing guard).
 *
 * PURE / offline / deterministic: scans the committed source as text + a scripted 036 layout fake.
 */

import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";

import * as instructions from "../../src/instructions/index.js";
import { recognizeInstructions } from "../../src/instructions/index.js";
import { fakeProjectLayout, fakeBinding, loadBodyFromText } from "./project-layout-fake.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const INSTRUCTIONS_SRC = join(HERE, "..", "..", "src", "instructions");

/** Every `*.ts` source file under `src/instructions/`. */
function instructionSourceFiles(): string[] {
  return readdirSync(INSTRUCTIONS_SRC)
    .filter((name) => name.endsWith(".ts"))
    .map((name) => join(INSTRUCTIONS_SRC, name));
}

function readAll(): { file: string; text: string }[] {
  return instructionSourceFiles().map((file) => ({ file, text: readFileSync(file, "utf8") }));
}

describe("T033(a) · consumes the 036 ProjectLayoutRef for *where* — re-implements no file discovery", () => {
  it("recognize.ts imports the layout TYPE (036), not 035, and from the onramp/layout module", () => {
    const recognize = readFileSync(join(INSTRUCTIONS_SRC, "recognize.ts"), "utf8");
    // it imports the ProjectLayout type from the 036 layout module
    expect(recognize).toMatch(/import\s+type\s*\{[^}]*\bProjectLayout\b[^}]*\}\s*from\s*["'][^"']*onramp\/layout[^"']*["']/);
    // and it actually delegates *where* to the layout view rather than scanning the fs
    expect(recognize).toMatch(/layout\.locate\(\s*["']instructions["']\s*\)/);
  });

  it("no instruction source re-implements file discovery (no fs/glob/readdir/stat/exists)", () => {
    const offenders: string[] = [];
    for (const { file, text } of readAll()) {
      if (/\bfrom\s+["']node:(fs|path)["']/.test(text)) offenders.push(`${file}: node:fs/path`);
      if (/\b(readdirSync|readdir|globSync|glob|statSync|existsSync|opendir|readFileSync)\b/.test(text)) {
        offenders.push(`${file}: file-discovery primitive`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("the recognizer drives the 036 layout view end-to-end without touching the fs", async () => {
    const layout = fakeProjectLayout({
      instructions: [fakeBinding("instructions", ["SOUL.md", "RULES.md"])],
    });
    const files = await recognizeInstructions(layout, {
      readBody: (p: string) => loadBodyFromText(`# ${p}\nfact\n`),
    });
    expect(files.map((f) => f.role).sort()).toEqual(["identity", "rules"]);
  });
});

describe("T033(b) · produces only the instruction portion of Prompt (instruction ≠ grounding)", () => {
  it("the instruction surface exports no AgentProvider/handler/generate/stream symbol", () => {
    const names = Object.keys(instructions);
    for (const banned of ["AgentProvider", "generate", "stream", "Handler", "InstructionHandler"]) {
      expect(names).not.toContain(banned);
    }
  });

  it("AssemblyInputs carry no grounding seam (asserted structurally)", async () => {
    const pre = await instructions.assembleInstructionLayer({
      files: [],
      agentSections: [],
      sink: {
        role: "instructions",
        path: ".ever/instructions.md",
        alias: ".ever/instructions.md",
        scope: "root",
        loadBody: async () => "",
      },
      scope: "root",
    });
    // a preamble is exactly { text, parts, contentHash } — no grounding member leaks through
    expect(Object.keys(pre).sort()).toEqual(["contentHash", "parts", "text"]);
  });
});

describe("T033(c) · adds no pipeline code (003) — it is a pure transform, not an orchestrator", () => {
  it("the instruction surface exports no pipeline-orchestration verb", () => {
    const names = Object.keys(instructions);
    for (const banned of ["route", "render", "project", "runPipeline", "pipeline", "ground", "retrieve"]) {
      expect(names).not.toContain(banned);
    }
  });
});

describe("T033(d) · enforces no duty / SoD / risk-tier (compliance lives elsewhere)", () => {
  it("'duties' is a recognized instruction ROLE, never an enforced policy gate", () => {
    // it is part of the recognized role family (a slot for authored text)…
    expect(instructions.BUILTIN_ALIASES.some((a) => a.role === "duties")).toBe(true);
    expect(instructions.ROLE_SLOT.duties).toBe(4);
    // …and the surface exports NO enforcement/risk-tier machinery
    const names = Object.keys(instructions);
    for (const banned of [
      "enforceDuties",
      "segregationOfDuties",
      "checkSoD",
      "riskTier",
      "RiskTier",
      "PolicyGate",
      "approve",
    ]) {
      expect(names).not.toContain(banned);
    }
  });

  it("no instruction source implements SoD/risk-tier enforcement logic", () => {
    const offenders: string[] = [];
    for (const { file, text } of readAll()) {
      // a recognized role name in a comment is fine; an enforcement IDENTIFIER is not
      if (/\b(enforceDuties|segregationOfDuties|riskTier|approveRefund|gateDuties)\b/.test(text)) {
        offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("T033(e) · no vendor/plugin baked into core (CON-001/NFR-005)", () => {
  it("instruction sources import only relative + node: + @ever-zero/* specifiers", () => {
    const FORBIDDEN_IMPORT_RE = /\bfrom\s+["'](?!\.|node:)([^"']+)["']/g;
    const offenders: string[] = [];
    for (const { file, text } of readAll()) {
      for (const match of text.matchAll(FORBIDDEN_IMPORT_RE)) {
        const spec = match[1] ?? "";
        const pkg = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0]!;
        if (!pkg.startsWith("@ever-zero/")) offenders.push(`${file}: imports "${spec}"`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("the layer mints no token and registers no plugin (always-on native, CON-001)", () => {
    const names = Object.keys(instructions);
    for (const banned of ["defineToken", "InstructionLayerRef", "registerPlugin", "createPlugin", "token"]) {
      expect(names).not.toContain(banned);
    }
    // and no source defines a Ref token for the instruction layer
    const offenders: string[] = [];
    for (const { file, text } of readAll()) {
      if (/\bdefineToken\b/.test(text)) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });
});
