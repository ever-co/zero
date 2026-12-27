/**
 * T017 — recognizeInstructions(layout): pin the located-file → role recognition seam
 * (041-agent-instructions; FR-005/FR-010/FR-011/FR-015; D6/D7; native, generic phrasing).
 * @ever-zero/core · packages/core/test/instructions/recognize-files.test.ts
 *
 * The happy-path role/code/scope cases are pinned by facts-not-code.test.ts (T011) and
 * subagent-no-bleed.test.ts (T014). This dedicated test pins the recognizer's INTERNAL contract that
 * those leave implicit and that downstream units rely on:
 *
 *   - scope DEFAULTS to 'root' when `opts.scope` is omitted (FR-005);
 *   - candidate paths are DEDUPED across multiple 036 LayoutBindings for the concept;
 *   - the BOTH sub-agent dir spellings recognized by 036 scope to the named sub-agent
 *     (`agents/<name>/…` AND `agent/subagents/<name>/…`, D6/D7);
 *   - the recognizer MOVES NO FILE — `loadBody()` is LAZY (the reader is invoked only on demand) and
 *     reads the recognized path's body (Principle 5: bodies are DATA, never executed);
 *   - each recognized `InstructionFile` round-trips `role`/`path`/`alias`/`scope` and is FROZEN
 *     (the layer is a pure, immutable recognition over the located layout);
 *   - the layer is ALWAYS-ON yet never required: zero recognized files → `[]`, no throw (FR-015).
 *
 * PURE / offline / deterministic: the scripted 036 ProjectLayout fake + in-memory bodies — no
 * model, no network, no secrets, no real fs of authored files.
 */

import { describe, it, expect } from "vitest";

import { recognizeInstructions } from "../../src/instructions/index.js";
import type { InstructionScope } from "../../src/instructions/index.js";
import { fakeProjectLayout, fakeBinding, loadBodyFromText } from "./project-layout-fake.js";

/** A readBody factory that records every path it is asked to read (to prove laziness). */
function recordingReader(bodies: Record<string, string>) {
  const reads: string[] = [];
  const readBody = (path: string): (() => Promise<string>) => {
    return async () => {
      reads.push(path);
      return bodies[path] ?? "";
    };
  };
  return { readBody, reads };
}

describe("T017 · recognizeInstructions scopes to 'root' by default", () => {
  it("omitting opts.scope recognizes the root-scope files only", async () => {
    const layout = fakeProjectLayout({
      instructions: [fakeBinding("instructions", ["SOUL.md", "agents/support/SOUL.md"])],
    });
    const files = await recognizeInstructions(layout, {
      readBody: (p) => loadBodyFromText(`# ${p}\n`),
    });
    // default 'root' === explicit 'root'
    expect(files.map((f) => f.path)).toEqual(["SOUL.md"]);
    expect(files.every((f) => f.scope === "root")).toBe(true);
  });
});

describe("T017 · candidate paths are deduped across bindings", () => {
  it("the same path located by two bindings yields a single InstructionFile", async () => {
    const layout = fakeProjectLayout({
      instructions: [
        fakeBinding("instructions", ["RULES.md"], { source: "dotever" }),
        fakeBinding("instructions", ["RULES.md", "DUTIES.md"], { source: "detected" }),
      ],
    });
    const files = await recognizeInstructions(layout, {
      readBody: (p) => loadBodyFromText(`# ${p}\n`),
    });
    const rulesPaths = files.filter((f) => f.path === "RULES.md");
    expect(rulesPaths).toHaveLength(1);
    expect(files.map((f) => f.path).sort()).toEqual(["DUTIES.md", "RULES.md"]);
  });
});

describe("T017 · both sub-agent directory spellings scope to the sub-agent (D6/D7)", () => {
  const scope: InstructionScope = { subAgent: "billing" };

  it("recognizes an `agents/<name>/` file for that sub-agent", async () => {
    const layout = fakeProjectLayout({
      instructions: [fakeBinding("instructions", ["agents/billing/RULES.md", "RULES.md"])],
    });
    const files = await recognizeInstructions(layout, {
      readBody: (p) => loadBodyFromText(`# ${p}\n`),
      scope,
    });
    expect(files.map((f) => f.path)).toEqual(["agents/billing/RULES.md"]);
    expect(files[0]?.scope).toEqual({ subAgent: "billing" });
  });

  it("recognizes an `agent/subagents/<name>/` file for that sub-agent", async () => {
    const layout = fakeProjectLayout({
      instructions: [
        fakeBinding("instructions", ["agent/subagents/billing/DUTIES.md", "DUTIES.md"]),
      ],
    });
    const files = await recognizeInstructions(layout, {
      readBody: (p) => loadBodyFromText(`# ${p}\n`),
      scope,
    });
    expect(files.map((f) => f.path)).toEqual(["agent/subagents/billing/DUTIES.md"]);
    expect(files[0]?.scope).toEqual({ subAgent: "billing" });
    expect(files[0]?.role).toBe("duties");
  });
});

describe("T017 · the recognizer moves no file — loadBody is lazy and reads the path", () => {
  it("does not read any body during recognition; reads on demand", async () => {
    const reader = recordingReader({ "SOUL.md": "# Identity\nI am precise.\n" });
    const layout = fakeProjectLayout({
      instructions: [fakeBinding("instructions", ["SOUL.md"])],
    });
    const files = await recognizeInstructions(layout, { readBody: reader.readBody });

    // recognition alone read nothing — no file was moved or eagerly slurped
    expect(reader.reads).toEqual([]);

    const body = await files[0]!.loadBody();
    expect(body).toBe("# Identity\nI am precise.\n");
    expect(reader.reads).toEqual(["SOUL.md"]); // read exactly the recognized path, on demand
  });
});

describe("T017 · each recognized InstructionFile is a frozen, fully-populated record", () => {
  it("round-trips role/path/alias/scope and is immutable", async () => {
    const layout = fakeProjectLayout({
      instructions: [fakeBinding("instructions", ["PROMPT.md"])],
    });
    const files = await recognizeInstructions(layout, {
      readBody: (p) => loadBodyFromText(`# ${p}\n`),
    });
    const file = files[0]!;
    expect(file.role).toBe("framing");
    expect(file.path).toBe("PROMPT.md");
    expect(file.alias).toBe("PROMPT.md");
    expect(file.scope).toBe("root");
    expect(Object.isFrozen(file)).toBe(true);
    expect(Object.isFrozen(files)).toBe(true);
  });
});

describe("T017 · always-on but never required (FR-015)", () => {
  it("zero recognized files returns [] without throwing", async () => {
    const layout = fakeProjectLayout({
      instructions: [fakeBinding("instructions", ["README.md", "src/index.ts"])],
    });
    const files = await recognizeInstructions(layout, {
      readBody: (p) => loadBodyFromText(`# ${p}\n`),
    });
    expect(files).toEqual([]); // README.md is Markdown but not a recognized alias; .ts dropped
  });
});
