/**
 * `0 migrate [<section>]` — Detect → Import → Map → Verify → Cut over a Next/Astro/CMS site
 * (feature 015; migration.contract.ts `MigrationOrchestrator.run`).
 *
 * Only confirmed FACTS are written to the data repo (Principle 1; NFR-001):
 *   - data access becomes a SkillFile (guidance) + a ToolDecl (declaration), never query code;
 *   - component shapes become markup-free KitSchema;
 *   - carried env vars are EnvRef (name only); mutation endpoints become author-confirmed tools.
 * The migration summary records the zero-application-code invariant as `appCodeLines: 0`.
 *
 * NON-DESTRUCTIVE BY DEFAULT (FR-001): a migration MUST NOT mutate the source app. READS use the source
 * cwd; WRITES go to `--out <dir>` (RECOMMENDED). With no `--out`, a detected foreign source app defaults
 * to a sibling `../<appname>-ever` and the source is left untouched; `--in-place` opts into writing into
 * the source (or a cwd that is already an Ever Zero repo). The summary reports `outDir` + `sourceUntouched`.
 */

import { Args, Flags } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { driveMigration, type MigrationSummary } from "../migration-orchestrator.js";

export type { MigrationSummary } from "../migration-orchestrator.js";

export default class Migrate extends EverCommand {
  static override summary = "Detect → import → map → verify → cut over a Next/Astro/CMS site.";
  static override description =
    "Migrates a Next/Astro/CMS site into an Ever Zero data repo: only confirmed FACTS are written (data " +
    "access → skill + tool decl; component shapes → markup-free KitSchema; env vars → name-only " +
    "EnvRef). The invariant `appCodeLines: 0` is asserted after a run (Principle 1, NFR-001). " +
    "NON-DESTRUCTIVE by default — the SOURCE app is never mutated: writes go to `--out <dir>` " +
    "(RECOMMENDED); with no --out a detected source app defaults to a sibling `../<app>-ever`. Use " +
    "--in-place to write into the source. Pass a section to limit scope; --import/--retain decide " +
    "per-CMS handling.";
  static override examples = [
    "0 migrate --out ../my-site-data",
    "0 migrate /blog --out ../my-site-data",
    "0 migrate --in-place",
    "0 migrate --import contentful --retain shopify --out ../my-site-data",
  ];
  static override args = {
    section: Args.string({ description: "limit migration to a section (e.g. /blog)", required: false }),
  };
  static override flags = {
    import: Flags.string({ description: "CMS(es) to import, comma-separated", multiple: true }),
    retain: Flags.string({ description: "CMS(es) to keep as a tool, comma-separated", multiple: true }),
    out: Flags.string({
      description: "write the migrated data repo HERE (RECOMMENDED; the source app is never mutated)",
    }),
    "in-place": Flags.boolean({
      description: "write into the source dir (off by default — the source is left untouched)",
      default: false,
    }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args, flags } = await this.parse(Migrate);
    if (ctx.resolved === null && !ctx.isEverRepo && ctx.repo.detectedApp === null) {
      return this.fail(
        { error: "no-app-detected", hint: "run inside a Next/Astro repo, or `0 init` for a fresh Ever Zero repo" },
        2,
      );
    }
    // A migration needs the model to distill data-access guidance (the offline provider when
    // creds-free, Principle 8). With no agent resolved we cannot run the extract pass.
    if (ctx.agent === null) {
      return this.fail({ error: "no-agent", hint: "run `0 add <provider>` (Principle 8)" }, 2);
    }

    // DRIVE the real MigrationOrchestrator over `ctx.cwd`: detect → extract (markup-free schemas +
    // distilled skills + capability tool decls) → import (the local CMS export; a LIVE source walk is
    // the env-gated leg) → map (write FACT files) → verify (re-check until the produced facts are
    // stable), then commit ONE reviewable DATA diff through the Git data-plane. Only confirmed facts
    // are written; `appCodeLines: 0` holds by construction.
    const imports = (flags.import ?? []).flatMap((s) => s.split(",")).map((s) => s.trim()).filter(Boolean);
    const retains = (flags.retain ?? []).flatMap((s) => s.split(",")).map((s) => s.trim()).filter(Boolean);
    const run = await driveMigration({
      cwd: ctx.cwd,
      agent: ctx.agent,
      git: ctx.git,
      detectedApp: ctx.repo.detectedApp,
      ...(args.section !== undefined ? { section: args.section } : {}),
      ...(flags.out !== undefined ? { outDir: flags.out } : {}),
      inPlace: flags["in-place"],
      imports,
      retains,
    });

    const summary: MigrationSummary = run.summary;
    return this.ok(
      {
        phase: "migrate",
        detectedApp: ctx.repo.detectedApp,
        section: args.section ?? null,
        decisions: { import: imports, retain: retains },
        // Report WHERE the migration wrote + whether the source was left untouched (FR-001).
        outDir: summary.outDir ?? ctx.cwd,
        sourceUntouched: summary.sourceUntouched ?? false,
        summary,
        files: run.files,
        schemas: run.schemas,
        tools: run.tools,
      },
      run.commit || undefined,
    );
  }
}
