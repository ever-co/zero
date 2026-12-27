/**
 * `0 config` — read or set ever.yml (FR-027). A read prints the parsed config; a set writes a
 * reviewable data diff (declarative YAML, never code — Principle 1).
 */

import { Flags } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { readEverYml, writeEverYml, setDeep } from "../ever-yml.js";

export default class Config extends EverCommand {
  static override summary = "Read or set ever.yml.";
  static override description =
    "Reads the parsed ever.yml (with any `--profile` overlay applied, FR-021), or sets a single key " +
    "to a value as a reviewable data diff (declarative YAML, never code — Principle 1).";
  static override examples = [
    "0 config",
    "0 config --set agent=ai-sdk",
    "0 config --profile staging",
  ];
  static override flags = {
    set: Flags.string({ description: "set a key (dot path) to a value, e.g. --set agent=ai-sdk" }),
    // `--profile <name>` is resolved by the base into ctx.config (FR-021); a read reflects the overlay.
    profile: Flags.string({ description: "show the config with a named --profile overlay applied" }),
  };

  protected override requiresBoot = false; // config read/set touches ever.yml only.

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { flags } = await this.parse(Config);
    const doc = await readEverYml(ctx.cwd);
    if (flags.set === undefined) {
      // When a `--profile` is active, ctx.config carries the overlaid (effective) config (FR-021).
      return this.ok({ config: ctx.config, raw: doc, profile: ctx.profile?.name ?? null });
    }
    const eq = flags.set.indexOf("=");
    if (eq < 0) return this.fail({ error: "usage", hint: "--set key=value" }, 2);
    const key = flags.set.slice(0, eq);
    const value = flags.set.slice(eq + 1);
    if (key.length === 0) return this.fail({ error: "usage", hint: "--set key=value" }, 2);
    // Set a key (dot path) to the value as a reviewable data diff. A single segment (`agent`) sets a
    // shallow top-level key (the historical behavior); a nested path (`a.b.c`) descends into/creates
    // the intermediate blocks (declarative YAML, never code — Principle 1).
    const next = setDeep(doc, key, value);
    await writeEverYml(ctx.cwd, next);
    return this.ok({ set: { key, value } });
  }
}
