/**
 * T010 — absent + empty instruction inputs degrade gracefully (041-agent-instructions;
 * FR-007/FR-015; native, generic phrasing).
 * @ever-zero/core · packages/core/test/instructions/absent-empty.test.ts
 *
 * The instruction layer is ALWAYS-ON but never required: with no recognized files the assembler
 * yields an empty preamble (no error, no parts). A whitespace-only file is treated as ABSENT — it
 * contributes no part and does not perturb the contentHash vs the no-input case.
 *
 * PURE / offline / deterministic: in-memory + committed-fixture bodies, no model/network.
 */

import { describe, it, expect } from "vitest";

import { assembleInstructionLayer } from "../../src/instructions/index.js";
import type { AssemblyInputs } from "../../src/instructions/index.js";
import { fixtureFile } from "./project-layout-fake.js";

const EMPTY_SINK = fixtureFile("instructions", "empty.md", {
  path: ".ever/instructions.md",
  alias: ".ever/instructions.md",
});

function emptyInputs(): AssemblyInputs {
  return { files: [], agentSections: [], sink: EMPTY_SINK, scope: "root" };
}

describe("T010 · no recognized files → an empty preamble, no error (FR-015)", () => {
  it("assembles without throwing and yields no parts", async () => {
    const pre = await assembleInstructionLayer(emptyInputs());
    expect(pre.parts).toEqual([]);
    expect(pre.text).toBe("");
    expect(typeof pre.contentHash).toBe("string"); // a stable hash of the empty set
  });

  it("the empty result is deterministic across runs", async () => {
    const a = await assembleInstructionLayer(emptyInputs());
    const b = await assembleInstructionLayer(emptyInputs());
    expect(a.contentHash).toBe(b.contentHash);
  });
});

describe("T010 · a whitespace-only file is treated as ABSENT", () => {
  it("an empty.md identity file contributes no part", async () => {
    const pre = await assembleInstructionLayer({
      files: [fixtureFile("identity", "empty.md")],
      agentSections: [],
      sink: EMPTY_SINK,
      scope: "root",
    });
    expect(pre.parts.some((p) => p.role === "identity")).toBe(false);
  });

  it("a whitespace-only sink does not perturb the empty-set hash", async () => {
    const withWhitespaceSink = await assembleInstructionLayer({
      files: [],
      agentSections: [],
      sink: fixtureFile("instructions", "empty.md", {
        path: ".ever/instructions.md",
        alias: ".ever/instructions.md",
      }),
      scope: "root",
    });
    const trulyEmpty = await assembleInstructionLayer(emptyInputs());
    expect(withWhitespaceSink.contentHash).toBe(trulyEmpty.contentHash);
    expect(withWhitespaceSink.text).toBe("");
  });
});
