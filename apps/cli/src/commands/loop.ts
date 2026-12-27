/**
 * `0 loop "<goal>"` — work autonomously toward a goal until an eval/budget stop bar
 * (FR-017, NFR-004; §38.2, §76.5).
 *
 * The run MUST refuse to start without a LoopBudget (eval bar + a ceiling). Enforcement is the
 * runtime's; the CLI wires + surfaces the caps. A cap hit is a TRACED stop, never silent. Every
 * production-affecting change still routes through propose → preview → gate → promote (FR-030).
 *
 * SUB-AGENT DISPATCH (FR-017, acceptance #10): `--agent <name>` loads a `.ever/agents/<name>.md`
 * specialist def (SubAgentRegistry) and dispatches the loop AS a BACKGROUND worker (dispatchAgent,
 * `background: true`) so a long render/eval sweep proceeds without blocking — the shipped verb now
 * actually reaches the tested dispatch helper (previously it was library-only, unreachable from any
 * command). The dispatch is bounded by the SAME LoopBudget and its work is driven by `ctx.agent`
 * behind the runner seam (Principle 8 — no model vendor here). The `AgentDispatch` handle (agent name,
 * background flag, terminal result) is surfaced in the VerbResult, and `--agent` awaits it inline so a
 * one-shot `0 loop --agent …` still returns the completed proposals (a console host may fire-and-forget).
 */

import { Args, Flags } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { parseLoopBudget } from "../loop-budget.js";
import { driveLoop } from "../loop-driver.js";
import { SubAgentRegistry, AgentDefError } from "../console/agents/registry.js";
import { dispatchAgent } from "../console/agents/dispatch.js";
import type { SubAgentDef } from "../console/contracts-v2.js";

export default class Loop extends EverCommand {
  static override summary = "Work autonomously toward a goal until an eval/budget stop bar.";
  static override description =
    "Runs the bounded self-improvement loop toward a goal. It REFUSES to start without a LoopBudget: " +
    "an `--eval-bar` AND at least one ceiling (`--spend` / `--max-tool-calls` / `--max-file-touches`) " +
    "are required (NFR-004). A cap hit is a traced stop, never silent; every production-affecting " +
    "change still routes through propose → preview → gate → promote (FR-030).";
  static override examples = [
    '0 loop "tighten the pricing copy" --eval-bar 0.9 --max-tool-calls 50',
    '0 loop "improve product blurbs" --eval-bar 0.85 --spend $5',
  ];
  static override args = {
    goal: Args.string({ description: "the goal to pursue", required: true }),
  };
  static override flags = {
    "eval-bar": Flags.string({ description: "stop at this golden-eval quality (0..1) — REQUIRED" }),
    spend: Flags.string({ description: "money cap, e.g. $5 (denial-of-wallet defence)" }),
    "max-tool-calls": Flags.string({ description: "max tool calls before stopping (positive integer)" }),
    "max-file-touches": Flags.string({ description: "max files the loop may touch (positive integer)" }),
    agent: Flags.string({
      description:
        "dispatch a `.ever/agents/<name>.md` specialist sub-agent as a BACKGROUND worker (FR-017)",
    }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args, flags } = await this.parse(Loop);
    if (!ctx.isEverRepo || ctx.resolved === null) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }
    const parsed = parseLoopBudget({
      evalBar: flags["eval-bar"],
      spend: flags.spend,
      maxToolCalls: flags["max-tool-calls"],
      maxFileTouches: flags["max-file-touches"],
    });
    if (!parsed.ok) {
      // Refuse to start uncapped (NFR-004).
      return this.fail({ error: "missing-budget", reason: parsed.reason }, 2);
    }
    if (ctx.agent === null) {
      return this.fail({ error: "no-agent", hint: "run `0 add <provider>` (Principle 8)" }, 2);
    }
    const agent = ctx.agent;

    // SUB-AGENT DISPATCH (FR-017): `--agent <name>` runs the loop AS a background specialist worker.
    if (flags.agent !== undefined) {
      let def: SubAgentDef;
      try {
        def = await new SubAgentRegistry(ctx.cwd).load(flags.agent);
      } catch (err) {
        if (err instanceof AgentDefError) {
          return this.fail({ error: "agent-def-invalid", agent: flags.agent, reason: err.errors }, 2);
        }
        // A missing `.ever/agents/<name>.md` (or an unreadable file) — surface it clearly, never silent.
        return this.fail(
          {
            error: "agent-not-found",
            agent: flags.agent,
            hint: `create it with \`0 agents create ${flags.agent}\` (.ever/agents/${flags.agent}.md)`,
          },
          2,
        );
      }
      // Dispatch the loop as a BACKGROUND worker: the runner drives the SAME bounded loop over
      // `ctx.agent`, so the sweep runs off the console's critical path (dispatchAgent returns the
      // handle immediately). We await the handle here so a one-shot `0 loop --agent` still returns the
      // completed proposals; a console host can instead keep the handle and let it run in the bg.
      let dispatchedRun: Awaited<ReturnType<typeof driveLoop>> | undefined;
      const handle = dispatchAgent(def, {
        budget: parsed.budget,
        background: true,
        run: async () => {
          dispatchedRun = await driveLoop(ctx.cwd, agent, args.goal, parsed.budget);
          return { stopped: dispatchedRun.stoppedBy !== "eval-bar" };
        },
      });
      const outcome = await handle.done;
      return this.ok({
        phase: "loop",
        goal: args.goal,
        budget: parsed.budget,
        agent: { name: handle.agent, background: handle.background, ...outcome },
        ...(dispatchedRun
          ? {
              proposals: dispatchedRun.proposals,
              stoppedBy: dispatchedRun.stoppedBy,
              iterations: dispatchedRun.iterations,
            }
          : { proposals: [], iterations: 0 }),
      });
    }

    // DRIVE the bounded self-improvement loop (observe → propose → gate) toward the goal under
    // `parsed.budget`. Each iteration asks the resolved Agent for one improvement proposal and gates
    // it; the run stops on the eval bar OR a ceiling — a TRACED stop, never silent (NFR-004). Every
    // proposal is a REVIEWABLE candidate; the loop never auto-promotes (FR-030). `proposals` is now
    // the REAL list the loop produced, not an empty array.
    const run = await driveLoop(ctx.cwd, agent, args.goal, parsed.budget);
    return this.ok({
      phase: "loop",
      goal: run.goal,
      budget: run.budget,
      proposals: run.proposals,
      stoppedBy: run.stoppedBy,
      iterations: run.iterations,
    });
  }
}
