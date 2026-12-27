/**
 * `0 schedule "<cmd>" <cadence>` — run a teaching/refresh command on a cadence (FR-019; §38.2).
 *
 * The scheduled command is itself a `0` invocation (e.g. `0 learn <feed>`). The cadence grammar is
 * a [NEEDS CLARIFICATION] in the doc; this surface accepts named (`daily`/`hourly`/`weekly`), an
 * `every <n><unit>` interval, or a raw cron expression, and records it declaratively in ever.yml.
 */

import { Args } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { readEverYml, writeEverYml, withSchedule } from "../ever-yml.js";

const NAMED = new Set(["hourly", "daily", "weekly", "monthly"]);

/** A normalized cadence descriptor (named | interval | cron). */
export type Cadence = { kind: "named" | "interval" | "cron"; value: string };

/** An `every <n><unit>` interval token (whitespace tolerated either side of the number). */
const INTERVAL_RE = /^every\s+(\d+)\s*(s|m|h|d)$/i;
/** A conventional 5-field cron expression (minute hour day-of-month month day-of-week). */
const CRON_RE = /^(\S+\s+){4}\S+$/;

/**
 * Validate a cadence string into a normalized descriptor, or `null` when it matches no form.
 *
 * Accepted forms (case-insensitive for named + interval):
 *   - named: `hourly` | `daily` | `weekly` | `monthly`
 *   - interval: `every <n><unit>` where unit ∈ s|m|h|d and n is a POSITIVE integer
 *   - cron: a 5-field cron expression
 *
 * A zero interval (`every 0m`) is rejected — a cadence must advance.
 *
 * @example parseCadence("daily")     // { kind: "named", value: "daily" }
 * @example parseCadence("every 30m") // { kind: "interval", value: "every 30m" }
 * @example parseCadence("0 9 * * 1") // { kind: "cron", value: "0 9 * * 1" }
 * @example parseCadence("every 0m")  // null
 */
export function parseCadence(cadence: string): Cadence | null {
  const c = cadence.trim();
  const lower = c.toLowerCase();
  if (NAMED.has(lower)) return { kind: "named", value: lower };
  const interval = INTERVAL_RE.exec(c);
  if (interval) {
    // Reject a zero interval — a cadence must advance (e.g. `every 0m` is not a schedule).
    if (Number(interval[1]) <= 0) return null;
    return { kind: "interval", value: lower };
  }
  // A 5-field cron expression.
  if (CRON_RE.test(c)) return { kind: "cron", value: c };
  return null;
}

export default class Schedule extends EverCommand {
  static override summary = "Run a teaching/refresh command on a cadence.";
  static override description =
    "Records a `0` command to re-run on a cadence, declaratively in ever.yml (data, never code — " +
    "Principle 1). The cadence accepts a named bucket (hourly|daily|weekly|monthly), an " +
    "`every <n><unit>` interval (unit ∈ s|m|h|d), or a 5-field cron expression.";
  static override examples = [
    "0 schedule '0 learn https://example.com/feed' daily",
    "0 schedule '0 review' 'every 6h'",
    "0 schedule '0 eval' '0 9 * * 1'   # every Monday at 09:00",
  ];
  static override args = {
    cmd: Args.string({ description: "the `0` command to run, quoted", required: true }),
    cadence: Args.string({ description: "daily | hourly | weekly | 'every 30m' | a cron expr", required: true }),
  };

  protected override requiresBoot = false;

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args } = await this.parse(Schedule);
    if (!ctx.isEverRepo) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }
    const cadence = parseCadence(args.cadence);
    if (cadence === null) {
      return this.fail({ error: "bad-cadence", hint: "use daily|hourly|weekly|'every 30m'|cron" }, 2);
    }
    // PERSIST the schedule declaratively into ever.yml's `schedule:` block — data, never code
    // (Principle 1). Idempotent: re-scheduling the same command replaces its cadence (one per
    // command). Registering it with the deploy target's cron/job runner is the hosted half
    // (TODO(infra)); the reviewable data record is the creds-free half and lands here.
    const doc = await readEverYml(ctx.cwd);
    const entry = { command: args.cmd, cadence: cadence.value, kind: cadence.kind };
    const next = withSchedule(doc, entry);
    await writeEverYml(ctx.cwd, next);
    return this.ok({ phase: "schedule", command: args.cmd, cadence, schedule: next.schedule });
  }
}
