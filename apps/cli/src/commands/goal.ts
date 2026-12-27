/**
 * `0 goal "<objective>"` — state an objective the loop pursues (FR-014, FR-016; §38.2).
 *
 * `goal` is a teaching verb (it appends an ordered journal entry) whose destination is the
 * loop's standing objective; `0 loop` then works toward it under a LoopBudget.
 *
 * The objective is FIRST recorded declaratively in ever.yml's `goals:` block — a creds-free data
 * write (Principle 1) that makes the standing objective real even when no AgentProvider is resolved
 * (the loop reads it from there). When an agent IS resolved the teaching path additionally projects
 * `.ever/goal.md` + appends the ordered journal entry (FR-016); without one, the data write is the
 * result and the verb still succeeds rather than erroring on a missing model.
 */

import { Args } from "@oclif/core";
import { TeachingEverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult, TeachingDestination } from "../contracts.js";
import { readEverYml, writeEverYml, withGoal } from "../ever-yml.js";

export default class Goal extends TeachingEverCommand {
  static override summary = "State an objective the loop pursues.";
  static override description =
    "Records a standing objective for the autonomous loop as a reviewable diff, plus one ordered " +
    "teaching-journal entry (FR-014, FR-016). `0 loop` then works toward it under a LoopBudget.";
  static override examples = [
    '0 goal "raise the pricing-page conversion rate"',
    '0 goal "keep every product description under 60 words"',
  ];
  static override args = {
    objective: Args.string({ description: "the objective", required: true }),
  };

  protected readonly declaredDestination: TeachingDestination = "loop-goal";
  protected readonly verbName = "goal";

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args } = await this.parse(Goal);
    if (!ctx.isEverRepo) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }
    // PERSIST the objective declaratively into ever.yml's `goals:` block FIRST — a creds-free data
    // write (Principle 1) that records the standing objective the loop reads, with or without a
    // resolved model. Idempotent: re-stating the same objective is a no-op append.
    const doc = await readEverYml(ctx.cwd);
    const next = withGoal(doc, args.objective);
    await writeEverYml(ctx.cwd, next);

    // When an AgentProvider is resolved, ALSO run the teaching path (project `.ever/goal.md` + append
    // the ordered journal entry, FR-016). Without one, the data write above is the result — the verb
    // succeeds rather than erroring on a missing model (creds-free floor).
    if (ctx.agent === null) {
      return this.ok({
        verb: this.verbName,
        destination: this.declaredDestination,
        objective: args.objective,
        goals: next.goals,
      });
    }
    const taught = await this.teach(args.objective, ctx);
    // Fold the persisted goals list into the teaching result so the data write is always visible.
    if (taught.ok) {
      return this.ok({ ...(taught.output as object), goals: next.goals }, taught.commit);
    }
    return taught;
  }
}
