/**
 * T011 — every recognized role is satisfiable by declarative Markdown alone; a code artifact is
 * NEVER recognized as an instruction (041-agent-instructions; FR-011; Principle 1 facts-never-code;
 * native, generic phrasing).
 * @ever-zero/core · packages/core/test/instructions/facts-not-code.test.ts
 *
 * `recognizeInstructions(layout, { readBody, scope })` consumes the 036 ProjectLayout view (the
 * already-landed seam — a scripted fake here for offline determinism), reads the located candidate
 * paths, maps each recognized Markdown alias to its role, and ADMITS ONLY declarative Markdown: a
 * `.ts` (code-shaped) candidate is dropped. No code artifact is ever produced — recognition only
 * READS facts (Principle 5).
 *
 * PURE / offline / deterministic: the scripted ProjectLayout fake + in-memory bodies, no model/network.
 */

import { describe, it, expect } from "vitest";

import { recognizeInstructions, BUILTIN_ALIASES } from "../../src/instructions/index.js";
import type { InstructionRole } from "../../src/instructions/index.js";
import { fakeProjectLayout, fakeBinding, loadBodyFromText } from "./project-layout-fake.js";

// A readBody factory: maps a located path → a loadBody closure over scripted Markdown.
function scriptedReader(bodies: Record<string, string>) {
  return (path: string): (() => Promise<string>) =>
    loadBodyFromText(bodies[path] ?? "");
}

describe("T011 · every recognized role is satisfiable by Markdown alone", () => {
  it("recognizes one InstructionFile per recognized Markdown alias present", async () => {
    const paths = BUILTIN_ALIASES.map((a) => a.filename);
    const layout = fakeProjectLayout({
      instructions: [fakeBinding("instructions", paths)],
    });
    const bodies = Object.fromEntries(
      paths.map((p) => [p, `# ${p}\nDeclarative fact for ${p}.\n`]),
    );
    const files = await recognizeInstructions(layout, { readBody: scriptedReader(bodies) });

    const rolesFound = new Set<InstructionRole>(files.map((f) => f.role));
    for (const { role } of BUILTIN_ALIASES) {
      expect(rolesFound.has(role)).toBe(true);
    }
    // each recognized file is a Markdown convention located by the layout
    expect(files.every((f) => f.path.endsWith(".md"))).toBe(true);
  });
});

describe("T011 · a code-shaped candidate is NOT recognized (FR-011)", () => {
  it("drops a .ts candidate; no code artifact is produced", async () => {
    const layout = fakeProjectLayout({
      instructions: [
        fakeBinding("instructions", ["SOUL.md", "not-an-instruction.ts"]),
      ],
    });
    const files = await recognizeInstructions(layout, {
      readBody: scriptedReader({
        "SOUL.md": "# Identity\nI am precise.\n",
        "not-an-instruction.ts": "export const instructions = {};\n",
      }),
    });
    expect(files.some((f) => f.path === "not-an-instruction.ts")).toBe(false);
    expect(files.some((f) => f.role === "identity")).toBe(true);
    // recognition reads facts only — it never returns a generated/code artifact
    expect(files.every((f) => f.path.endsWith(".md"))).toBe(true);
  });

  it("an unseeded layout recognizes nothing (no error)", async () => {
    const layout = fakeProjectLayout({});
    const files = await recognizeInstructions(layout, { readBody: scriptedReader({}) });
    expect(files).toEqual([]);
  });
});
