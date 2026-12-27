/**
 * `0 new <skill>` — scaffold ONE blank Agent-Skills `SKILL.md` (+ folder) into the resolved project
 * layout (042; FR-011/FR-012; default `.ever/skills/<id>/SKILL.md`).
 *
 *   0 new triage                                   # scaffold a blank skill stub
 *   0 new triage --title "Triage" --description "…" # seed the frontmatter
 *
 * This is the ONLY data-repo write in this feature, and it writes a FACTS/MD skill stub only — NEVER
 * code (Principle 1). It validates the kebab-case id (`invalid-id`), refuses to overwrite an existing
 * skill (`skill-exists`), and appends one teaching-journal entry like the other authoring verbs.
 * (Distinct from `0 add`, which INSTALLS an existing skill from the catalog.) THIN: it delegates the
 * scaffold to `ops/agent-verbs.ts`, which resolves the 036 layout location.
 *
 * STATUS: stub (T003). The shell + oclif metadata are load-bearing now; Phase B wires the real
 * scaffold (and surfaces the ops' `invalid-id`/`skill-exists`/`not-implemented` until then).
 */

import { Args, Flags } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { scaffoldBlankSkill } from "../ops/agent-verbs.js";

export default class New extends EverCommand {
  static override summary = "Scaffold ONE blank skill (SKILL.md) into the resolved layout.";
  static override description =
    "Scaffolds one blank Agent-Skills SKILL.md (+ folder) into the resolved project layout (default " +
    ".ever/skills/<id>/SKILL.md). FACTS/MD only — never code (Principle 1). Validates the kebab-case id, " +
    "refuses to overwrite an existing skill, and appends one teaching-journal entry. Distinct from `0 " +
    "add`, which installs an existing skill (FR-011/FR-012).";
  static override examples = [
    "0 new triage",
    "0 new triage --title 'Triage' --description 'routes incoming reports'",
  ];
  static override args = {
    skill: Args.string({ description: "the kebab-case skill id (folder + SKILL.md name)", required: true }),
  };
  static override flags = {
    title: Flags.string({ description: "seed the SKILL.md `name` frontmatter (defaults to a title-cased id)" }),
    description: Flags.string({ description: "seed the SKILL.md `description` frontmatter" }),
    json: Flags.boolean({ description: "machine-readable output", default: false }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args, flags } = await this.parse(New);
    if (!ctx.isEverRepo) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }
    const opts = {
      ...(flags.title !== undefined ? { title: flags.title } : {}),
      ...(flags.description !== undefined ? { description: flags.description } : {}),
    };
    // Pure delegation: the ops resolve the 036 skills location under the repo root and scaffold the
    // blank SKILL.md (the only data-repo write in this feature).
    const result = await scaffoldBlankSkill(args.skill, opts, { cwd: ctx.cwd });
    return result.exitCode === 0
      ? this.ok(result.json)
      : this.fail(result.json, result.exitCode);
  }
}
