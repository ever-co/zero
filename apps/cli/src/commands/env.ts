/**
 * `0 env <ls|add|update|rm|pull|run>` — manage env-var SECRET REFERENCES + per-environment model
 * scoping across the three environments (FR-006, FR-007; Principle 9 / NFR-006). Values are NEVER
 * stored in ever.yml — only references by name.
 *
 *   0 env ls [--env production|preview|development] [--branch <b>]
 *   0 env add <NAME> <secret-ref-by-name> [--env <e>] [--branch <b>]
 *   0 env update <NAME> <secret-ref-by-name> [--env <e>]
 *   0 env rm <NAME> [--env <e>]
 *   0 env pull [--env <e>] [--file <path>] [--resolve]   # writes a local env file (alias of `0 pull --resolve`)
 *   0 env run -- <cmd…> [--env <e>]               # injects vars WITHOUT writing to disk
 *
 * One-shot + deterministic: exit code + machine-readable output, never a prompt (FR-013, §70.3).
 */

import { Args, Flags } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import { selectedSecretsProviderFor, unboundSecretsBackend, type CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { EverYmlEnvOps, asEnvironment, resolveModelFor } from "../ops/environments.js";
import { readEverYml } from "../ever-yml.js";

const ACTIONS = ["ls", "add", "update", "rm", "pull", "run"] as const;
type EnvAction = (typeof ACTIONS)[number];

export default class Env extends EverCommand {
  static override summary = "Manage env-var references + per-environment model scoping.";
  static override description =
    "Manages env-var SECRET REFERENCES (by name, never values — Principle 9) and per-environment " +
    "model scoping across production/preview/development. `pull` writes a local env file; `run` " +
    "injects vars for a subcommand WITHOUT writing to disk. One-shot + machine-readable (FR-013).";
  static override examples = [
    "0 env ls --env production",
    "0 env add DATABASE_URL $DATABASE_URL --env production",
    "0 env rm DATABASE_URL --env preview",
    "0 env pull --env development --file .env.local",
    "0 env pull --env development --resolve   # resolve refs→VALUES into a gitignored .env (local dev)",
    "0 env run --env development -- node script.js",
  ];
  static override strict = false; // accept the trailing name/ref positionals and `run -- <cmd>`.
  static override args = {
    action: Args.string({ description: ACTIONS.join(" | "), required: true, options: [...ACTIONS] }),
    name: Args.string({ description: "the env var name (add|update|rm)", required: false }),
    ref: Args.string({ description: "the secret reference BY NAME (add|update)", required: false }),
  };
  static override flags = {
    env: Flags.string({ description: "environment scope", options: ["production", "preview", "development"] }),
    branch: Flags.string({ description: "per-branch override scope" }),
    file: Flags.string({ description: "the local env file `pull` writes" }),
    resolve: Flags.boolean({
      description:
        "on `pull`: ALSO resolve references to VALUES through the secrets provider into a runtime-only " +
        "gitignored env file for local dev (default writes by-name references only). Unresolved refs " +
        "keep their raw `@ref`.",
      default: false,
    }),
    json: Flags.boolean({ description: "machine-readable output", default: false }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args, flags, argv } = await this.parse(Env);
    if (!ctx.isEverRepo) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }
    const action = args.action as EnvAction;
    const env = asEnvironment(flags.env);
    // 051 FR-014: thread the boot-resolved `SecretsProviderRef` WINNER into the env ops so
    // `run`/`pull --resolve` decrypt through the SELECTED backend (`secrets.provider: <id>`). With
    // no selected backend this is `undefined` and the ops keep the creds-free
    // `LocalDevSecretsProvider` fallback — byte-identical to the pre-051 path.
    const ops = new EverYmlEnvOps(ctx.cwd, undefined, selectedSecretsProviderFor(ctx));
    // 051 FR-018 / R104: values come from the SELECTED backend or not at all — a selection that did
    // not bind must never resolve from the local dev store instead.
    if (action === "run" || (action === "pull" && flags.resolve)) {
      const unbound = await unboundSecretsBackend(ctx);
      if (unbound !== undefined) {
        return this.fail({ error: "secrets-backend-unavailable", backend: unbound.backend, message: unbound.reason }, 1);
      }
    }

    switch (action) {
      case "ls": {
        const vars = await ops.ls(env, flags.branch);
        const doc = await readEverYml(ctx.cwd);
        // Per-environment model selection resolves from declarative ever.yml (FR-007): preview→local,
        // prod→hosted. Secrets are surfaced BY NAME, never inlined (NFR-006).
        return this.ok({ action: "ls", env, branch: flags.branch ?? null, env_vars: vars, model: resolveModelFor(doc, env) });
      }
      case "add":
      case "update": {
        if (!args.name || !args.ref) {
          return this.fail({ error: "usage", hint: `0 env ${action} <NAME> <secret-ref-by-name>` }, 2);
        }
        try {
          await ops.withRef(args.ref)[action](env, args.name, flags.branch !== undefined ? { branch: flags.branch } : undefined);
          return this.ok({ action, env, name: args.name, ref: args.ref });
        } catch (err) {
          return this.fail({ error: "secret-value-rejected", message: String(err) }, 2);
        }
      }
      case "rm": {
        if (!args.name) return this.fail({ error: "usage", hint: "0 env rm <NAME>" }, 2);
        await ops.rm(env, args.name);
        return this.ok({ action: "rm", env, name: args.name });
      }
      case "pull": {
        // Writes a LOCAL env file. RESOLVED: the `0 pull` / `0 env pull` split is
        // COLLAPSED — `0 pull --resolve` now performs THIS SAME resolution (the unified capability lives
        // under `0 pull`). `0 env pull` is KEPT as a thin alias delegating to the SAME `EverYmlEnvOps.pull`
        // env-resolution (no behavior change, no duplication). --resolve resolves references to VALUES
        // into a runtime-only gitignored file for local dev (default writes by-name references only —
        // Principle 9). Unresolved refs keep their @ref.
        const out = await ops.pull(env, flags.file, { resolve: flags.resolve });
        return this.ok({ action: "pull", env, file: out.file, wroteFile: true, resolved: flags.resolve, aliasOf: "0 pull --resolve" });
      }
      case "run": {
        // Inject vars WITHOUT writing to disk (FR-006). The trailing tokens after the action are the
        // command (oclif strict=false collects them in argv).
        const command = (argv as string[]).slice(1).filter((t) => t !== "--");
        const res = await ops.run(env, command);
        return this.ok({ action: "run", env, command, exitCode: res.exitCode, wroteFile: false });
      }
      default:
        return this.fail({ error: "unknown-action", action }, 2);
    }
  }
}
