/**
 * `0 add <name>` — install + configure an extension at runtime; wire ever.yml as a data diff
 * (FR-007, FR-028; §70.4). Delegates loading/grant/wiring to @ever-zero/kernel; the verb appears in
 * `0 --help` on next load with NO core rebuild.
 *
 * Two install KINDS, dispatched by the catalog (027-agentic-primitives §72.8):
 *   - a catalogued SKILL (e.g. `0 add query-postgres`) → pull the full skill into `.ever/skills/`
 *     via @ever-zero/catalog's `installSkill` (the residual: `0 add <skill>` now really installs a skill);
 *   - otherwise → a PLUGIN package (`0 add ui` → ever-plugin-ui), wired into ever.yml `plugins:`.
 *
 * `0 add ui` is the conventional way the optional dashboard (ever-plugin-ui) surfaces `0 ui`.
 *
 * HONESTY (FR-002): the verb NEVER reports a silent success on a FAILED plugin install. When the
 * package manager runs but exits non-zero (e.g. `ECONNREFUSED` to a dead registry, a `404`), the verb
 * returns `{ok:false, error:"install-failed", …}` with a NON-ZERO exit and the installer's captured
 * stderr — the ever.yml `plugins:` diff still landed (the reviewable declarative intent) and is
 * reported so `0 remove` reverses it or a retry re-runs the install. A `unavailable` install (no PM on
 * PATH / offline box) stays a success per FR-013 (the kernel picks the package up once it is present).
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";
import { Args } from "@oclif/core";
import { installSkill, isCatalogSkill } from "@ever-zero/catalog";
import type { SkillFileSink } from "@ever-zero/catalog";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { readEverYml, writeEverYml, withPlugin } from "../ever-yml.js";
import { resolvePluginPackage } from "../package-name.js";
import { detectPackageManager, runPackageManager } from "../package-manager.js";
import { ensureLocalInstallRoot } from "../install-plugin.js";

/**
 * A Node-FS {@link SkillFileSink} for @ever-zero/catalog — the catalog package owns no `node:fs` edge.
 * Exported so the real on-disk install path is e2e-testable (E-F5) without going through the verb.
 */
export function nodeSkillSink(cwd: string): SkillFileSink {
  return {
    resolve: (...segments: string[]) => path.resolve(cwd, ...segments),
    exists: async (p: string) => {
      try {
        await fs.access(p);
        return true;
      } catch {
        return false;
      }
    },
    mkdir: async (p: string) => {
      await fs.mkdir(p, { recursive: true });
    },
    writeFile: async (p: string, contents: string) => {
      await fs.writeFile(p, contents, "utf8");
    },
  };
}

export default class Add extends EverCommand {
  static override summary =
    "Install + configure an extension at runtime; wire ever.yml as a data diff.";
  static override description =
    "Install a catalogued SKILL (into .ever/skills/) or a PLUGIN package (wired into ever.yml `plugins:`). " +
    "The verb appears in `0 --help` on next load with NO core rebuild. `0 remove <name>` cleanly reverses it.";
  static override examples = [
    "0 add ui            # install the optional dashboard plugin (ever-plugin-ui)",
    "0 add mcp           # install the MCP plugin (ever-plugin-mcp)",
    "0 add query-postgres  # pull a catalogued skill into .ever/skills/",
  ];
  static override args = {
    name: Args.string({ description: "the extension/skill name (e.g. mcp, rest, auth, ui, query-postgres)", required: true }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args } = await this.parse(Add);
    if (!ctx.isEverRepo) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }

    // A catalogued SKILL installs into .ever/skills/ (a FACT, Principle 1) — not into ever.yml.
    if (isCatalogSkill(args.name)) {
      const result = await installSkill(args.name, nodeSkillSink(ctx.cwd));
      return this.ok({
        phase: "add",
        kind: "skill",
        skill: result.name,
        path: result.path,
        status: result.status,
        bodyPending: result.bodyPending,
      });
    }

    // Otherwise: a PLUGIN package, wired into ever.yml as a reviewable data diff. TWO halves:
    //   1. the DECLARATIVE half — wire `pkg` into ever.yml `plugins:` (the reviewable data diff);
    //   2. the PACKAGE half — install `pkg` into node_modules so the kernel discovers its manifest
    //      on next load. The install is GUARDED: a missing PM / offline box reports `unavailable`
    //      (the ever.yml diff still landed) rather than failing the verb (FR-013).
    const pkg = resolvePluginPackage(args.name);
    const doc = await readEverYml(ctx.cwd);
    const next = withPlugin(doc, pkg);
    await writeEverYml(ctx.cwd, next);
    // Root the install at THIS repo so the package lands in `cwd/node_modules` — the ONLY place the
    // kernel discovers plugins. Without a local package.json the PM walks UP and installs into an
    // ancestor's node_modules (e.g. a `0 init` run inside an existing project), which the kernel never
    // scans → bare `0` stays offline despite a "successful" install. Creates a minimal manifest if none.
    const manifestCreated = await ensureLocalInstallRoot(ctx.cwd);
    const pm = await detectPackageManager(ctx.cwd);
    // Capture the PM's stderr so a FAILED install (a dead registry's ECONNREFUSED, a 404, …) can be
    // surfaced HONESTLY — this verb used to report `{ok:true}`/exit 0 even when the install failed.
    const install = await runPackageManager(ctx.cwd, pm, "install", pkg, undefined, { captureStderr: true });

    // HONESTY (the silent-success bug): if the package manager RAN but exited non-zero, the plugin is
    // NOT actually installed — the kernel will never discover its manifest. Report a NON-ZERO exit with
    // the installer's stderr so a caller (a human or a driving agent) sees the failure, instead of a
    // misleading success. The ever.yml `plugins:` diff still landed (it is the reviewable declarative
    // intent, FR-007) and is reported, so `0 remove` cleanly reverses it or a retry re-runs the install.
    //
    // An `unavailable` install (no PM on PATH / offline box) is NOT a failure: FR-013 says the verb
    // stays scriptable and the kernel picks the package up once it is present — that path keeps `ok`.
    if (install.status === "failed") {
      return this.fail(
        {
          error: "install-failed",
          phase: "add",
          kind: "plugin",
          package: pkg,
          // The ever.yml diff DID land — report it so the operator can `0 remove` or retry.
          plugins: next.plugins,
          install,
          manifestCreated,
          ...(install.stderr !== undefined ? { stderr: install.stderr } : {}),
          hint: `the package manager (${pm}) exited ${install.exitCode ?? "non-zero"} installing ${pkg}; check the registry/network, then re-run \`0 add ${args.name}\` (or \`0 remove ${args.name}\` to drop the ever.yml entry).`,
        },
        1,
      );
    }

    return this.ok({
      phase: "add",
      kind: "plugin",
      package: pkg,
      plugins: next.plugins,
      install,
      manifestCreated,
    });
  }
}
