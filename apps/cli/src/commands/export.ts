/**
 * `0 export <target>` — materialize the agent for an external TARGET via the generation layer (037),
 * writing a build artifact + an honest fidelity report OUTSIDE the data repo (042; FR-001..FR-004).
 *
 *   0 export export:a                 # materialize for an opaque target into the build cache
 *   0 export export:a --out ./build   # choose the output dir (must be OUTSIDE the data repo)
 *   0 export export:a --commit        # commit the artifact as a marked generated artifact (P10)
 *   0 export export:a --json          # the machine-readable ExportReport
 *
 * THIN front door (NFR-001): this verb owns NO codegen. It parses/projects only; the materialize
 * pipeline (generation → eval gate → policy gate → cache) belongs to the resolved 037 provider, which
 * this verb reaches via `ops/agent-verbs.ts`. The artifact is born `Untrusted` and reported with its
 * gate verdict; the verb never executes it (Principle 6). An unknown/unavailable target is a typed
 * failure, never a fabricated artifact (Principle 5). Native-generic: a target is an OPAQUE id.
 *
 * THIN front door, IMPLEMENTED (T016): the shell + oclif metadata parse/project only; the materialize
 * pipeline belongs to the resolved 037 provider, reached via `ops/agent-verbs.ts`.
 *
 * TODO(CL-1, research.md#open-items-routed-to-governance): a dry-run / multi-target `0 export`
 *   invocation is not yet specified — today the verb materializes exactly one named target. Revisit
 *   when Governance settles the target-vs-runtime overlap.
 * TODO(CL-2, research.md#open-items-routed-to-governance): how an UNAVAILABLE L2 validator is surfaced
 *   in the export report (a distinct status vs. folding into `gate-blocked`) is open — today the verb
 *   projects the provider's gate verdict verbatim.
 */

import { Args, Flags } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { runExport } from "../ops/agent-verbs.js";
import { makeExportDriverForTarget } from "../ops/export-driver.js";
import { loadLocalDevSecrets } from "../ops/secrets-provider.js";

export default class Export extends EverCommand {
  static override summary =
    "Materialize the agent for an external target via the generation layer (writes a build artifact).";
  static override description =
    "Front door to the generation/materialization layer (037): resolves an opaque TARGET against the " +
    "resolved provider, runs generation → eval gate → policy gate → cache, writes the artifact OUTSIDE " +
    "the data repo, and reports an honest per-element fidelity map. The artifact is born Untrusted and " +
    "reported with its gate verdict; this verb owns no codegen and never executes the artifact " +
    "(FR-001..FR-004, Principle 6).";
  static override examples = [
    "0 export export:a",
    "0 export export:a --out ./build --commit",
    "0 export export:a --json",
  ];
  static override args = {
    target: Args.string({
      description:
        "the export target — a NAMED adapter installed as @ever-zero/export-<target>, resolved through the " +
        "kernel ever.export registry; or an opaque 037 target id (e.g. export:a)",
      required: true,
    }),
  };
  static override flags = {
    out: Flags.string({ description: "output dir for the artifact (ALWAYS outside the data repo)" }),
    commit: Flags.boolean({ description: "commit as a marked generated artifact (raises the eval bar)", default: false }),
    seed: Flags.integer({ description: "generation seed (part of the materialization cache key)" }),
    json: Flags.boolean({ description: "machine-readable ExportReport", default: false }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args, flags } = await this.parse(Export);
    if (!ctx.isEverRepo) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }
    // Pure delegation: the resolved 037 provider produces + gates the artifact; this verb projects
    // the honest outcome. ctx.resolved is the SOLE reach into 037 (T025 — the front door touches the
    // generation layer only through the resolved seam; the command owns no codegen).
    const flagArg = {
      ...(flags.out !== undefined ? { out: flags.out } : {}),
      commit: flags.commit,
      ...(flags.seed !== undefined ? { seed: flags.seed } : {}),
      json: flags.json,
    };
    // SECRETS BY NAME (T027, FR-013, Principle 9): a target credential the materialization references is
    // resolved through the by-name boundary (`ops/secrets-provider.ts`), NEVER read from ever.yml or
    // echoed. The default is the creds-free LOCAL/dev provider (env + `.ever/secrets.local.json`,
    // offline floor); a host swaps a live vault/KMS-backed provider in declaratively (Principle 8). The
    // op references credentials by name only and never inlines a value into the report (T014 asserts it).
    const secrets = await loadLocalDevSecrets(ctx.cwd);
    // NAMED-TARGET support (046, additive): when the kernel resolved the accumulating ever.export
    // registry, build a driver for a NAMED adapter (installed as @ever-zero/export-<target>) and hand it to
    // `runExport` so the verb drives the REAL 037 engine for it. `makeExportDriverForTarget` lives in
    // `ops/export-driver.ts`
    // (NOT here) so this command keeps importing neither @ever-zero/runtime nor @ever-zero/plugin (front-door
    // purity, NFR-001). A bare opaque id with NO matching adapter ⇒ `undefined` ⇒ the existing opaque-id
    // path runs unchanged (back-compat; the seam reports honestly).
    const driver = makeExportDriverForTarget(args.target, {
      resolved: ctx.resolved,
      cwd: ctx.cwd,
      secrets,
    });
    const result = await runExport(args.target, flagArg, {
      resolved: ctx.resolved,
      secrets,
      ...(driver !== undefined ? { driver } : {}),
    });
    return result.exitCode === 0
      ? this.ok(result.json)
      : this.fail(result.json, result.exitCode);
  }
}
