/**
 * `0 agents <list|create>` — manage specialist sub-agents under `.ever/agents/` (FR-016; §38.2).
 *
 *   0 agents list                                   # deterministic one-shot listing (CI-safe)
 *   0 agents create <name> --description <d> --tools <t,t>
 *
 * `0 agents list` is one-shot + deterministic: exit code + machine-readable output, never a prompt
 * (acceptance #16, FR-013, §70.3).
 */

import { Args, Flags } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { SubAgentRegistry } from "../console/agents/registry.js";

const ACTIONS = ["list", "create"] as const;
type AgentsAction = (typeof ACTIONS)[number];

export default class Agents extends EverCommand {
  static override summary = "Manage specialist sub-agents under .ever/agents/.";
  static override description =
    "Lists or creates specialist sub-agents under .ever/agents/ (FR-016). `0 agents list` is a " +
    "deterministic one-shot listing (CI-safe); `0 agents create` writes an agent file with a scoped " +
    "tool set as a reviewable data diff.";
  static override examples = [
    "0 agents list",
    "0 agents create eval-sweeper --description 'runs the eval suite' --tools read,eval",
  ];
  static override args = {
    action: Args.string({ description: ACTIONS.join(" | "), required: true, options: [...ACTIONS] }),
    name: Args.string({ description: "the agent name (create)", required: false }),
  };
  static override flags = {
    description: Flags.string({ description: "agent description (create)" }),
    tools: Flags.string({ description: "comma-separated scoped tool set (create)" }),
    json: Flags.boolean({ description: "machine-readable output", default: false }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args, flags } = await this.parse(Agents);
    if (!ctx.isEverRepo) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }
    const action = args.action as AgentsAction;
    const registry = new SubAgentRegistry(ctx.cwd);

    if (action === "list") {
      const agents = await registry.list();
      return this.ok({ action: "list", agents });
    }

    // create
    if (!args.name) return this.fail({ error: "usage", hint: "0 agents create <name> --description <d> --tools <t,t>" }, 2);
    const tools = (flags.tools ?? "").split(",").map((t) => t.trim()).filter(Boolean);
    const file = await registry.create({
      name: args.name,
      description: flags.description ?? args.name,
      tools,
    });
    return this.ok({ action: "create", name: args.name, file, tools });
  }
}
