/**
 * `0 providers <list>` (alias `0 adapters`) — list what the kernel ALREADY resolved for this
 * environment: each ProviderRef seam → its single winning impl, plus the resolved runtime(s) (042;
 * FR-008..FR-010).
 *
 *   0 providers list              # every resolved seam → winning impl (incl. runtimes)
 *   0 adapters                    # the same data, framed as the "adapters" view (alias)
 *   0 providers list --json       # machine-readable ResolvedRegistry
 *
 * READ-ONLY: it mirrors boot-time resolution (decided ONCE at boot; Principle 8) and changes NOTHING.
 * A seam selected in ever.yml but not bound/resolvable is reported selected-but-unresolved (named, with
 * a reason) — never invented or omitted (Principle 5). `0 adapters` is a STATIC alias (mirror precedent:
 * check.ts `aliases=['doctor']`). THIN: it delegates to `ops/agent-verbs.ts`. Native-generic: a provider
 * is reported by its registered id (e.g. "runtime:b"), never a brand.
 *
 * IMPLEMENTED (T020): the shell + oclif metadata (incl. the alias) parse/project only; the read-only
 * mirror is computed by `ops/agent-verbs.ts` from the same `ResolvedRuntime` `0 check`/status reads.
 *
 * TODO(CL-4, ../../docs/specs/042-cli-agent-verbs/research.md#open-items-routed-to-governance):
 *   greenfield provider listing — how default winners are annotated when there is NO `ever.yml`
 *   (an explicit "default (native)" marker vs. the bare resolved id) is open. Today the listing reports
 *   the resolved ids with `isDefault` derived from the native runtime source.
 * TODO(CL-6, ../../docs/specs/042-cli-agent-verbs/research.md#open-items-routed-to-governance):
 *   `0 adapters` framing — whether it is a STRICT alias of `0 providers list` (resolved seams) or
 *   ALSO lists the available export targets — is open. Today it is a strict static alias rendering the
 *   same boot-time resolution; neither view mutates selection.
 */

import { Args, Flags } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { listResolvedProviders } from "../ops/agent-verbs.js";

const ACTIONS = ["list"] as const;
type ProvidersAction = (typeof ACTIONS)[number];

export default class Providers extends EverCommand {
  static override summary =
    "List the runtimes/providers the kernel resolved for this environment (read-only).";
  static override description =
    "Read-only mirror of boot-time resolution: every ProviderRef seam → its single winning impl, plus " +
    "the resolved runtime(s). A seam selected in ever.yml but not bound is reported selected-but-" +
    "unresolved (named, honest), never invented or omitted. `0 adapters` is the same data framed as the " +
    "adapters view (FR-008..FR-010).";
  static override examples = ["0 providers list", "0 adapters", "0 providers list --json"];
  // `0 adapters` resolves to this same command (mirror precedent: check.ts aliases=['doctor']).
  static override aliases = ["adapters"];
  static override args = {
    action: Args.string({ description: ACTIONS.join(" | "), required: false, options: [...ACTIONS], default: "list" }),
  };
  static override flags = {
    json: Flags.boolean({ description: "machine-readable output", default: false }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { flags } = await this.parse(Providers);
    if (!ctx.isEverRepo) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }
    // Pure delegation: the ops read ctx.resolved (the SAME boot resolution `0 check` surfaces) and
    // project the resolved-registry snapshot — read-only, never re-resolving (Principle 8).
    const result = await listResolvedProviders({ json: flags.json }, { resolved: ctx.resolved });
    return result.exitCode === 0 ? this.ok(result.json) : this.fail(result.json, result.exitCode);
  }
}
