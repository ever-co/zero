/**
 * The INTERACTIVE runOnboarding path in src/prompts.ts (28% covered: only the
 * non-interactive short-circuit + validateProjectName ran before).
 *
 * runOnboarding's TTY flow carries REAL branch logic that downstream depends on: the seed-kind
 * select resolves into a concrete `SeedSource` (docs ⇒ {kind,folder}; prompt-with-intent ⇒
 * {kind,intent}; prompt-empty ⇒ {kind} only; blank ⇒ {kind:'blank'}) and the `ensure` guard maps a
 * Ctrl-C cancel to a typed `PromptCancelledError`. We drive it through a SCRIPTED @clack/prompts
 * mock (the same seam the suite already stubs) — no real TTY — and assert each resolved shape.
 *
 * Each test resets modules and installs a fresh scripted mock so the answer sequence is deterministic.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

const CANCEL = Symbol.for("clack:cancel");

/**
 * Install a scripted @clack/prompts mock. `text`/`select` answers are dequeued in call order from
 * the provided arrays; an answer of CANCEL drives the cancel path. Returns a loader for prompts.ts.
 */
async function withScriptedClack(script: { texts: unknown[]; selects: unknown[] }) {
  vi.resetModules();
  const texts = [...script.texts];
  const selects = [...script.selects];
  vi.doMock("@clack/prompts", () => ({
    intro: () => {},
    outro: () => {},
    cancel: () => {},
    isCancel: (v: unknown) => v === CANCEL,
    text: async () => (texts.length ? texts.shift() : ""),
    select: async () => (selects.length ? selects.shift() : ""),
  }));
  return import("../src/prompts.js");
}

afterEach(() => {
  vi.doUnmock("@clack/prompts");
  vi.resetModules();
});

describe("runOnboarding — interactive seed resolution (src/prompts.ts)", () => {
  it("seed 'docs' resolves to { kind: 'docs', folder } from the follow-up text prompt", async () => {
    const { runOnboarding } = await withScriptedClack({
      // text prompts in order: name, then docs folder.
      texts: ["acme", "./docs"],
      // select prompts in order: seed-kind, gitHost, modelServing.
      selects: ["docs", "gitlab", "local"],
    });
    const inputs = await runOnboarding({});
    expect(inputs.name).toBe("acme");
    expect(inputs.seed).toEqual({ kind: "docs", folder: "./docs" });
    expect(inputs.gitHost).toBe("gitlab");
    expect(inputs.modelServing).toBe("local");
  });

  it("seed 'prompt' with an intent resolves to { kind: 'prompt', intent }", async () => {
    const { runOnboarding } = await withScriptedClack({
      texts: ["acme", "A boutique coffee roaster in Lisbon."],
      selects: ["prompt", "github", "hosted"],
    });
    const inputs = await runOnboarding({});
    expect(inputs.seed).toEqual({ kind: "prompt", intent: "A boutique coffee roaster in Lisbon." });
  });

  it("seed 'prompt' with an EMPTY intent resolves to { kind: 'prompt' } (no intent field)", async () => {
    const { runOnboarding } = await withScriptedClack({
      texts: ["acme", "   "], // whitespace-only intent ⇒ trimmed empty ⇒ no intent
      selects: ["prompt", "github", "in-browser"],
    });
    const inputs = await runOnboarding({});
    expect(inputs.seed).toEqual({ kind: "prompt" });
    expect(inputs.modelServing).toBe("in-browser");
  });

  it("seed 'blank' resolves to { kind: 'blank' } with no follow-up text", async () => {
    const { runOnboarding } = await withScriptedClack({
      texts: ["acme"], // only the name prompt; blank needs no follow-up
      selects: ["blank", "gitea", "hosted"],
    });
    const inputs = await runOnboarding({});
    expect(inputs.seed).toEqual({ kind: "blank" });
    expect(inputs.gitHost).toBe("gitea");
  });
});

describe("runOnboarding — cancel maps to PromptCancelledError (the ensure guard)", () => {
  it("a cancelled name prompt throws PromptCancelledError", async () => {
    const mod = await withScriptedClack({ texts: [CANCEL], selects: [] });
    await expect(mod.runOnboarding({})).rejects.toBeInstanceOf(mod.PromptCancelledError);
  });

  it("a cancelled seed-kind select throws PromptCancelledError", async () => {
    const mod = await withScriptedClack({ texts: ["acme"], selects: [CANCEL] });
    await expect(mod.runOnboarding({})).rejects.toThrow(/cancelled/i);
  });
});
