/**
 * `0 connect <dsn>` — bind a live data source so facts stay fresh → .ever/ + a skill
 * (FR-013, FR-016). The DSN references a secret BY NAME; the value is never stored (Principle 9).
 */

import { Args } from "@oclif/core";
import { TeachingEverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult, TeachingDestination } from "../contracts.js";

export default class Connect extends TeachingEverCommand {
  static override summary = "Bind a live data source so facts stay fresh (→ .ever/ + a skill).";
  static override description =
    "Binds a live data source as an INTENT; the model writes the connection wiring plus a skill via " +
    "a reviewable diff, and appends one ordered teaching-journal entry (FR-013, FR-016). The DSN " +
    "MUST reference its credential BY NAME (e.g. $DATABASE_URL) — an inlined credential is rejected " +
    "(Principle 9).";
  static override examples = [
    "0 connect $DATABASE_URL",
    "0 connect postgres://db.internal/app?sslmode=require   # host-only, secret by name",
  ];
  static override args = {
    dsn: Args.string({
      description: "a DSN or a secret reference by name (never the secret value)",
      required: true,
    }),
  };

  protected readonly declaredDestination: TeachingDestination = "ever+skill";
  protected readonly verbName = "connect";

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args } = await this.parse(Connect);
    // Guard: a connect DSN must be a reference by name, not an inlined credential blob.
    if (looksLikeInlineSecret(args.dsn)) {
      return this.fail(
        {
          error: "secret-value-inline",
          hint: "pass a secret reference by name (e.g. $DATABASE_URL), never the value (Principle 9).",
        },
        2,
      );
    }
    return this.teach(`connect data source ${args.dsn}`, ctx);
  }
}

/**
 * A DSN that embeds credentials inline (`scheme://user:pass@host`) is rejected — the credential
 * must be referenced by name instead (Principle 9). Returns true when an inlined `user:pass@`
 * userinfo segment is present.
 *
 * Exported so the guard is unit-testable independently of oclif's command runner.
 *
 * @example looksLikeInlineSecret("postgres://u:p@db")  // true  — inlined password
 * @example looksLikeInlineSecret("postgres://db/app")  // false — host-only
 * @example looksLikeInlineSecret("$DATABASE_URL")       // false — reference by name
 */
export function looksLikeInlineSecret(dsn: string): boolean {
  return /:\/\/[^/\s:@]+:[^/\s@]+@/.test(dsn);
}
