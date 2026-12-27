/**
 * `0 skills <list|info>` — inspect the Agent-Skills surface the project resolved (042; FR-005..FR-007).
 *
 *   0 skills list                 # the skills resolved for this project (id, title, source, origin)
 *   0 skills info <id>            # one resolved skill's manifest + provenance + allowed tools
 *   0 skills list --json          # machine-readable output
 *
 * READ-ONLY: both actions only READ the resolved skills (the layout's `skills/<id>/SKILL.md`, the
 * `SkillPoint` contributions, and the catalog) — they NEVER install, fetch, or mutate anything
 * (installing is the existing `0 add`; this feature only ADDS the inspection verbs). A topic+subcommand
 * surface (`0 skills list`/`0 skills info`) modeled as ONE command with an `action` positional + an
 * optional `id`, mirroring `0 agents list|create`. THIN: it delegates to `ops/agent-verbs.ts`.
 *
 * WIRING (Phase B, FR-005/FR-006/FR-007): the command builds the REAL production `SkillsRegistry`
 * adapter (`./skills-registry.ts`) from the resolved context — the 036 layout's per-skill
 * `.ever/skills/<id>/SKILL.md` (validated open-standard manifests), the plugin `SkillPoint`
 * contributions on the resolved registry, and the `@ever-zero/catalog` Skills catalog — threaded as
 * `deps.registry` into the ops.
 * Without this the ops fail typed `layout-unresolved` (no fabricated listing, Principle 5); with it the
 * verbs report real resolved skills (and a `unknown-skill` for an id no source resolved).
 */

import { Args, Flags } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { listSkills, skillInfo } from "../ops/agent-verbs.js";
import { makeSkillsRegistry } from "../skills-registry.js";

const ACTIONS = ["list", "info"] as const;
type SkillsAction = (typeof ACTIONS)[number];

export default class Skills extends EverCommand {
  static override summary = "Inspect the Agent-Skills surface the project resolved (read-only).";
  static override description =
    "Read-only inspection of the resolved skills: `0 skills list` lists every skill resolved across the " +
    "layout, plugin SkillPoint contributions, and the catalog (with honest provenance); `0 skills info " +
    "<id>` shows one skill's manifest + provenance + allowed tools. Never installs or mutates anything " +
    "(that is `0 add`) (FR-005..FR-007).";
  static override examples = ["0 skills list", "0 skills info triage", "0 skills list --json"];
  static override args = {
    action: Args.string({ description: ACTIONS.join(" | "), required: true, options: [...ACTIONS] }),
    id: Args.string({ description: "the skill id (info)", required: false }),
  };
  static override flags = {
    json: Flags.boolean({ description: "machine-readable output", default: false }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args, flags } = await this.parse(Skills);
    if (!ctx.isEverRepo) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }
    const action = args.action as SkillsAction;

    // Build the REAL SkillsRegistry adapter from the resolved context (layout ▸ point ▸ catalog) and
    // thread it as `deps.registry`. Without this the ops fail typed `layout-unresolved` (P5).
    const registry = await makeSkillsRegistry({ cwd: ctx.cwd, resolved: ctx.resolved });

    if (action === "list") {
      const result = await listSkills({ json: flags.json }, { resolved: ctx.resolved, registry });
      // Wrap the resolved skill list in the standard envelope `{ action, skills }` — mirroring the
      // sibling `0 agents list` (`{ action: "list", agents }`), so consumers read a stable shape
      // rather than a bare array (the `listSkills` op returns the array as its json payload).
      return result.exitCode === 0
        ? this.ok({ action: "list", skills: result.json })
        : this.fail(result.json, result.exitCode);
    }

    // info
    if (!args.id) return this.fail({ error: "usage", hint: "0 skills info <id>" }, 2);
    const result = await skillInfo(args.id, { json: flags.json }, { resolved: ctx.resolved, registry });
    return result.exitCode === 0 ? this.ok(result.json) : this.fail(result.json, result.exitCode);
  }
}
