/**
 * COMMAND_SURFACE + findVerb — the machine-checkable verb catalog (data-model §2/§3; §70.1).
 *
 * Asserts the load-bearing properties of the catalog the never-prompt guard and `0 check` rely on:
 * every teaching verb lands in its declared destination and appends the journal (except `why`),
 * and the conventional operator verbs keep their Vercel/Git names (FR-029).
 */

import { describe, expect, it } from "vitest";
import { COMMAND_SURFACE, findVerb } from "../src/command-surface.js";
import type { VerbSpec } from "../src/contracts.js";

const TEACHING_VERBS = [
  "fact",
  "correct",
  "forget",
  "prefer",
  "always",
  "never",
  "tone",
  "learn",
  "connect",
  "goal",
] as const;

describe("COMMAND_SURFACE — the typed verb catalog (§70.1)", () => {
  it("findVerb resolves a known verb and returns undefined for an unknown one", () => {
    expect(findVerb("build")?.name).toBe("build");
    expect(findVerb("totally-not-a-verb")).toBeUndefined();
  });

  it("every verb name is unique", () => {
    const names = COMMAND_SURFACE.map((v) => v.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it("exposes the conventional Vercel/Git operator verbs by their familiar names (FR-029)", () => {
    for (const name of ["dev", "build", "deploy", "promote", "rollback", "alias", "logs", "env", "link"]) {
      expect(findVerb(name), `missing operator verb: ${name}`).toBeDefined();
    }
  });

  it("enumerates all ten teaching verbs (FR-010/FR-012/FR-013/FR-014)", () => {
    for (const name of TEACHING_VERBS) {
      const v = findVerb(name);
      expect(v, `missing teaching verb: ${name}`).toBeDefined();
      expect(v!.teaching?.intent).toBe(true);
    }
  });

  it("lands fact/correct/forget in content; prefer/always/never/tone in instructions", () => {
    for (const name of ["fact", "correct", "forget"]) {
      expect(findVerb(name)!.teaching!.destination).toBe("content");
    }
    for (const name of ["prefer", "always", "never", "tone"]) {
      expect(findVerb(name)!.teaching!.destination).toBe("instructions");
    }
    expect(findVerb("learn")!.teaching!.destination).toBe("content+skills");
    expect(findVerb("connect")!.teaching!.destination).toBe("ever+skill");
    expect(findVerb("goal")!.teaching!.destination).toBe("loop-goal");
  });

  it("every teaching verb appends the journal EXCEPT `why` (FR-016, NFR-006)", () => {
    for (const name of TEACHING_VERBS) {
      expect(findVerb(name)!.teaching!.appendsJournal).toBe(true);
    }
    const why = findVerb("why")!;
    expect(why.sideEffect).toBe("read-only");
    expect(why.teaching!.appendsJournal).toBe(false);
    expect(why.teaching!.destination).toBe("none");
  });

  it("marks `loop` as autonomous so it carries a budget (FR-017)", () => {
    expect(findVerb("loop")!.sideEffect).toBe("autonomous");
  });

  it("declares the bare register as a session, not a one-shot verb", () => {
    const bare = findVerb("(bare)")!;
    expect(bare.register).toBe("console");
    expect(bare.sideEffect).toBe("session");
  });

  it("every spec carries at least one FR trace", () => {
    const offenders = COMMAND_SURFACE.filter((v: VerbSpec) => v.fr.length === 0);
    expect(offenders).toEqual([]);
  });

  it("models shadow:promote's route arg as variadic (data-model §7)", () => {
    const promote = findVerb("shadow:promote")!;
    expect(promote.args[0]?.variadic).toBe(true);
  });
});
