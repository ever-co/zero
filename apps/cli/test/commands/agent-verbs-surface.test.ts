/**
 * T011 (042-cli-agent-verbs, Phase B) — the four agent verbs (+ the `adapters` alias) are REGISTERED
 * on the additive `0` surface and DISPATCHABLE, every pre-existing verb is unchanged, and the alias
 * shadows nothing (FR-001/FR-005/FR-008/FR-011; CON-001; Principle 5).
 *
 *   - each verb file default-exports a `EverCommand` with its declared args/flags;
 *   - `0 providers` carries the static `adapters` alias (mirror precedent: check.ts aliases=['doctor']);
 *   - the typed COMMAND_SURFACE catalog gains export/skills/providers/adapters/new entries (so
 *     `0 check`/status discovery + the surface guard see them) — ADDITIVELY (every prior entry kept);
 *   - no new verb/alias shadows a pre-existing command name.
 *
 * No kernel boot, no model, no network (Principle 3/8).
 */

import { describe, expect, it } from "vitest";
import { EverCommand } from "../../src/base-command.js";
import { COMMAND_SURFACE, findVerb } from "../../src/command-surface.js";
import Export from "../../src/commands/export.js";
import Skills from "../../src/commands/skills.js";
import Providers from "../../src/commands/providers.js";
import New from "../../src/commands/new.js";

describe("042 agent verbs are registered + dispatchable (T011, additive `0` surface)", () => {
  it("each verb file default-exports a EverCommand", () => {
    for (const Cmd of [Export, Skills, Providers, New]) {
      expect(Cmd.prototype instanceof EverCommand).toBe(true);
    }
  });

  it("0 export / skills / providers / new declare their positional args", () => {
    expect(Object.keys(Export.args)).toContain("target");
    expect(Object.keys(Skills.args)).toEqual(expect.arrayContaining(["action", "id"]));
    expect(Object.keys(Providers.args)).toContain("action");
    expect(Object.keys(New.args)).toContain("skill");
  });

  it("0 providers carries the static `adapters` alias", () => {
    expect(Providers.aliases).toContain("adapters");
  });

  it("the COMMAND_SURFACE catalog gains the agent verbs (export/skills/providers/adapters/new)", () => {
    for (const name of ["export", "skills", "providers", "adapters", "new"]) {
      expect(findVerb(name), `COMMAND_SURFACE is missing '${name}'`).toBeTruthy();
    }
  });

  it("the new surface entries are read-only/scaffold/materialize — never a fabricated side-effect", () => {
    expect(findVerb("export")!.sideEffect).toBe("deploy");
    expect(findVerb("skills")!.sideEffect).toBe("read-only");
    expect(findVerb("providers")!.sideEffect).toBe("read-only");
    expect(findVerb("adapters")!.sideEffect).toBe("read-only");
    expect(findVerb("new")!.sideEffect).toBe("data-diff");
  });

  it("every pre-existing verb is UNCHANGED (additive — the prior catalog is a subset)", () => {
    // A snapshot of pre-042 verb names; each must still resolve unchanged.
    const priorNames = [
      "init", "dev", "build", "deploy", "promote", "rollback", "alias", "domains", "inspect",
      "logs", "env", "link", "pull", "add", "remove", "plugins", "content", "memory", "validate",
      "agents", "fact", "correct", "forget", "prefer", "always", "never", "tone", "learn",
      "connect", "goal", "why", "loop", "workflow", "schedule", "replay", "watch", "review",
      "eval", "shadow", "migrate", "ui", "login", "check", "config", "status", "targets",
    ];
    for (const name of priorNames) {
      expect(findVerb(name), `pre-existing verb '${name}' was removed`).toBeTruthy();
    }
  });

  it("no agent verb's alias shadows a pre-existing command name", () => {
    const names = new Set(COMMAND_SURFACE.map((v) => v.name));
    for (const Cmd of [Export, Skills, Providers, New]) {
      for (const alias of Cmd.aliases ?? []) {
        // `adapters` is a NEW surface entry (the alias view), so it is allowed to appear in the
        // catalog; it must not collide with a DIFFERENT pre-existing primary command.
        expect(alias === "adapters" || !names.has(alias), `alias '${alias}' shadows a command`).toBe(true);
      }
    }
  });
});

describe("042 additive-surface guard — nothing removed/renamed/shadowed (T033, CON-001/Principle 5)", () => {
  it("the COMMAND_SURFACE has NO duplicate verb names (additive entries collide with nothing)", () => {
    const names = COMMAND_SURFACE.map((v) => v.name);
    const dups = names.filter((n, i) => names.indexOf(n) !== i);
    expect(dups, `duplicate surface names: ${dups.join(", ")}`).toEqual([]);
  });

  it("`adapters` is the ONLY oclif alias the agent verbs add, and it resolves to `providers`", () => {
    // The adapters view is reachable ONLY as an alias of the providers command — it is not a second
    // command class. (oclif resolves `0 adapters` → the Providers command via the static alias.)
    expect(Providers.aliases).toContain("adapters");
    expect(Export.aliases ?? []).toEqual([]);
    expect(Skills.aliases ?? []).toEqual([]);
    expect(New.aliases ?? []).toEqual([]);
  });

  it("the adapters surface entry mirrors the providers entry (same read-only resolution view)", () => {
    const providers = findVerb("providers")!;
    const adapters = findVerb("adapters")!;
    // Same read-only side-effect class — the alias renders the SAME boot-time resolution, not a
    // distinct mutation surface.
    expect(adapters.sideEffect).toBe(providers.sideEffect);
    expect(adapters.sideEffect).toBe("read-only");
  });

  it("each new surface entry carries the additive metadata the discovery surface needs", () => {
    for (const name of ["export", "skills", "providers", "adapters", "new"]) {
      const entry = findVerb(name)!;
      expect(entry.name, `${name} has a name`).toBe(name);
      expect(typeof entry.purpose, `${name} has a purpose`).toBe("string");
      expect(entry.purpose.length, `${name} purpose is non-empty`).toBeGreaterThan(0);
    }
  });
});
