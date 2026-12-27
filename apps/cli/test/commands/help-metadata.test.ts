/**
 * Help-metadata guardrails for the `0` command surface.
 *
 * The verbs are the operator-facing surface; their `--help` is load-bearing. These tests assert the
 * additive help metadata (summary + examples + opt-in aliases) is present and well-formed, and that
 * no command's aliases collide with a real command name. They are intentionally additive: they add
 * coverage without changing any command's observable run behavior.
 */

import { describe, expect, it } from "vitest";
import type { Command } from "@oclif/core";

import Fact from "../../src/commands/fact.js";
import Correct from "../../src/commands/correct.js";
import Forget from "../../src/commands/forget.js";
import Prefer from "../../src/commands/prefer.js";
import Always from "../../src/commands/always.js";
import Never from "../../src/commands/never.js";
import Tone from "../../src/commands/tone.js";
import Learn from "../../src/commands/learn.js";
import Connect from "../../src/commands/connect.js";
import Goal from "../../src/commands/goal.js";
import Why from "../../src/commands/why.js";
import Deploy from "../../src/commands/deploy.js";
import Promote from "../../src/commands/promote.js";
import Rollback from "../../src/commands/rollback.js";
import Remove from "../../src/commands/remove.js";
import Add from "../../src/commands/add.js";
import Loop from "../../src/commands/loop.js";
import Schedule from "../../src/commands/schedule.js";
import Check from "../../src/commands/check.js";
import Env from "../../src/commands/env.js";

type CmdClass = typeof Command;

const TEACHING: Array<[string, CmdClass]> = [
  ["fact", Fact],
  ["correct", Correct],
  ["forget", Forget],
  ["prefer", Prefer],
  ["always", Always],
  ["never", Never],
  ["tone", Tone],
  ["learn", Learn],
  ["connect", Connect],
  ["goal", Goal],
];

const ALL: Array<[string, CmdClass]> = [
  ...TEACHING,
  ["why", Why],
  ["deploy", Deploy],
  ["promote", Promote],
  ["rollback", Rollback],
  ["remove", Remove],
  ["add", Add],
  ["loop", Loop],
  ["schedule", Schedule],
  ["check", Check],
  ["env", Env],
];

describe("command help metadata (additive)", () => {
  it("every sampled command carries a non-empty summary", () => {
    for (const [name, Cmd] of ALL) {
      expect(typeof Cmd.summary, `${name}.summary`).toBe("string");
      expect((Cmd.summary ?? "").length, `${name}.summary non-empty`).toBeGreaterThan(0);
    }
  });

  it("every sampled command carries a non-empty description", () => {
    for (const [name, Cmd] of ALL) {
      expect(typeof Cmd.description, `${name}.description`).toBe("string");
      expect((Cmd.description ?? "").length, `${name}.description non-empty`).toBeGreaterThan(0);
    }
  });

  it("every sampled command ships at least one example", () => {
    for (const [name, Cmd] of ALL) {
      expect(Array.isArray(Cmd.examples), `${name}.examples`).toBe(true);
      expect(Cmd.examples.length, `${name}.examples non-empty`).toBeGreaterThan(0);
    }
  });

  it("every teaching-verb example invokes its own verb", () => {
    for (const [name, Cmd] of TEACHING) {
      for (const ex of Cmd.examples) {
        const command = typeof ex === "string" ? ex : ex.command;
        expect(command, `${name} example mentions \`0 ${name}\``).toContain(`0 ${name}`);
      }
    }
  });

  it("`0 remove` exposes the additive rm/uninstall aliases", () => {
    expect(Remove.aliases).toEqual(expect.arrayContaining(["rm", "uninstall"]));
  });

  it("`0 check` exposes the additive doctor alias", () => {
    expect(Check.aliases).toContain("doctor");
  });

  it("no sampled command's aliases collide with another command's primary name", () => {
    const names = new Set(ALL.map(([n]) => n));
    for (const [name, Cmd] of ALL) {
      for (const alias of Cmd.aliases ?? []) {
        expect(names.has(alias), `${name} alias '${alias}' must not shadow a command name`).toBe(false);
      }
    }
  });
});
