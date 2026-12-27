/**
 * Every CI ops verb returns a deterministic, machine-readable result and never opens a prompt on the
 * one-shot path (T013, FR-013, NFR-002, §70.3). Verbs extend the EverCommand base whose `opensPrompt`
 * is `false` by construction.
 */

import { describe, expect, it } from "vitest";
import { COMMAND_SURFACE, findVerb } from "../../src/command-surface.js";

const CI_VERBS = ["deploy", "promote", "rollback", "env", "logs", "inspect", "alias", "validate", "agents"];

describe("one-shot determinism (FR-013, §70.3)", () => {
  it("every CI ops verb is in the command surface as a one-shot `verb` register", () => {
    for (const name of CI_VERBS) {
      const verb = findVerb(name);
      expect(verb, `missing verb ${name}`).toBeDefined();
      expect(verb!.register).toBe("verb");
    }
  });

  it("no ops verb is declared as a session/console primitive (would open a prompt)", () => {
    for (const name of CI_VERBS) {
      expect(findVerb(name)!.sideEffect).not.toBe("session");
    }
  });

  it("validate is read-only (never mutates the repo, FR-026)", () => {
    expect(findVerb("validate")!.sideEffect).toBe("read-only");
  });

  it("the surface has no duplicate verb names", () => {
    const names = COMMAND_SURFACE.map((v) => v.name);
    expect(new Set(names).size).toBe(names.length);
  });
});
