/**
 * `0 pull [--env] [--resolve] [--file]` — pull the hosted project's settings + env REFERENCES into
 * local config (FR-008; §62 Table 33, §70.5). The `vercel pull` analog, binding distinct from
 * `0 link`.
 *
 * RESOLVED: the `0 pull` / `0 env pull` split is COLLAPSED under ONE `0 pull`.
 * `0 pull` always reconciles the hosted settings + env REFERENCES into `ever.yml` (the settings half);
 * adding `--resolve` ALSO writes the resolved runtime env FILE — the exact job `0 env pull` does —
 * reusing the SAME env-resolution (`EverYmlEnvOps.pull` over ops/environments.ts), never duplicating
 * it. `0 env pull` is KEPT as a thin alias that delegates to the same resolution (so existing flows +
 * muscle memory keep working); the capability is now unified under `0 pull`. Both verbs still exist.
 *
 * One-shot + deterministic: exit code + machine-readable output, never a prompt (FR-013, §70.3).
 */

import { Flags } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import { resolveDeployOps, selectedSecretsProviderFor, unboundSecretsBackend, type CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { asEnvironment, EverYmlEnvOps } from "../ops/environments.js";
import { readEverYml } from "../ever-yml.js";
import { normalizeHostedSettings } from "../ops/hosted-settings-http.js";
import type { HostedSettingsSource } from "../ops/deploy-ops.js";
import { InsecureHostError, InvalidHostError, isNotFound, isSignedOut } from "@ever-zero/ever-one";
import { hostedClient, hostedSession, isEverOneTarget, type EverOneDeps } from "../ops/ever-one-session.js";

export default class Pull extends EverCommand {
  static override summary = "Pull hosted project settings + env references into local config.";
  static override description =
    "Pulls the hosted project's settings + env REFERENCES (by name) into local config (distinct from " +
    "`0 link` which binds the project). The `0 pull` / `0 env pull` " +
    "split is collapsed under `0 pull` — add `--resolve` to ALSO write the resolved runtime env file " +
    "(the job `0 env pull` does, reusing the same env-resolution). `0 env pull` stays a thin alias. " +
    "One-shot + deterministic + machine-readable (FR-013).";
  static override examples = [
    "0 pull",
    "0 pull --env production",
    "0 pull --env development --resolve   # ALSO write the resolved runtime .env (collapses 0 env pull)",
  ];
  static override flags = {
    env: Flags.string({ description: "environment scope", options: ["production", "preview", "development"] }),
    resolve: Flags.boolean({
      description:
        "ALSO write the resolved runtime env file for the scope (the unified `0 env pull` job): resolve " +
        "references to VALUES through the secrets provider into a gitignored .env for local dev. " +
        "Unresolved refs keep their raw `@ref`. Default writes settings+refs into ever.yml only.",
      default: false,
    }),
    file: Flags.string({ description: "the local env file `--resolve` writes (default .env)" }),
    json: Flags.boolean({ description: "machine-readable output", default: false }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { flags } = await this.parse(Pull);
    // 051 FR-018 / R104: `--resolve` with a selected secrets backend that did not bind (its boot failed,
    // so `ctx.resolved` is null) is refused up front — before anything rewrites ever.yml, and never
    // reported as "not an Ever Zero repo" nor resolved from the local dev store.
    if (ctx.isEverRepo && flags.resolve) {
      const unbound = await unboundSecretsBackend(ctx);
      if (unbound !== undefined) {
        return this.fail({ error: "secrets-backend-unavailable", backend: unbound.backend, message: unbound.reason }, 1);
      }
    }
    if (!ctx.isEverRepo || ctx.resolved === null) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 link` first" }, 2);
    }
    const env = flags.env !== undefined ? asEnvironment(flags.env) : undefined;
    // HOSTED (Ever One parity R108): a repo linked to Ever One (`link.target: ever`) with a resolvable
    // key pulls its settings from `GET /api/projects/settings` — the by-NAME references only; values
    // stay in Ever One (Principle 9). Without a key the pull stays the local reconcile, as before.
    let hostedSettings: HostedSettingsSource | undefined;
    try {
      hostedSettings = await this.hostedSettingsSource(ctx.cwd);
    } catch (err) {
      if (err instanceof InvalidHostError || err instanceof InsecureHostError) {
        return this.fail({ error: "invalid-host", message: String(err), hint: "check EVER_ONE_HOST" }, 2);
      }
      return this.fail({ error: "pull-failed", message: String(err) }, 1);
    }
    const ops = resolveDeployOps(ctx, undefined, hostedSettings);
    try {
      // REAL no-infra half: read the binding + the env-var references in scope (by name) so the pull
      // reports what it WOULD reconcile (the settings half — written into ever.yml below).
      const plan = await ops.pullPlan(env);
      // NOT-LINKED GUARD: an INITIALIZED repo (ever.yml + .ever/) with NO `link:` block passes the
      // isEverRepo/resolved guard above (it IS an ever repo; the runtime booted), but there is no hosted
      // project to pull FROM — so a bare `0 pull` here would silently no-op (exit 0). Refuse honestly
      // with the actionable exit-2 pointing at `0 link` first (distinct from `not-an-ever-repo`, which is
      // a BARE non-ever dir; this repo IS an ever repo, it just isn't linked yet).
      if (plan.link === null || plan.link === undefined) {
        return this.fail({ error: "not-linked", hint: "run `0 link` first" }, 2);
      }
      // REAL local merge: reconcile the hosted settings (from the wired creds-free local source) into
      // ever.yml as a reviewable data diff (local values win, refs by name — Principle 9). When no
      // hosted source is wired the doc is reconciled unchanged. The LIVE hosted fetch is env-gated by
      // wiring a hosted `HostedSettingsSource` into DeployOps (it needs the login token + project API).
      await ops.pull(env);

      // COLLAPSE: with `--resolve`, ALSO write the resolved runtime env
      // FILE — the exact job `0 env pull` does — reusing the SAME env-resolution (EverYmlEnvOps.pull
      // over ops/environments.ts), NOT a duplicate. Resolves refs→VALUES through the secrets provider
      // into a gitignored .env for local dev (unresolved refs keep their raw `@ref`). This unifies the
      // capability under `0 pull`; `0 env pull` remains a thin alias to the same resolution.
      let envFile: string | null = null;
      if (flags.resolve) {
        // The SELECTED secrets backend (e.g. Ever One's, R104), exactly like `0 env pull --resolve`.
        const envOps = new EverYmlEnvOps(ctx.cwd, undefined, selectedSecretsProviderFor(ctx));
        const out = await envOps.pull(asEnvironment(flags.env), flags.file, { resolve: true });
        envFile = out.file;
      }

      return this.ok({
        phase: "pull",
        env: env ?? null,
        link: plan.link,
        env_refs: plan.env_refs,
        // The split is collapsed: `0 pull --resolve` now ALSO writes the runtime env file (the unified
        // `0 env pull` capability). `0 env pull` is kept as a thin alias to the same resolution.
        resolved: flags.resolve,
        envFile,
        unifiesEnvPull: true,
        hosted: hostedSettings !== undefined,
      });
    } catch (err) {
      // Ever One: an unknown project (another workspace's key, or an id where a slug belongs) is NOT
      // an empty pull; a key it no longer accepts means "sign in again".
      if (isNotFound(err)) {
        return this.fail(
          { error: "unknown-project", message: String(err), hint: "check `link.project` (an Ever One slug) and the key's workspace (`0 whoami`)" },
          2,
        );
      }
      if (isSignedOut(err)) {
        return this.fail({ error: "signed-out", message: String(err), hint: "run `0 login` again" }, 1);
      }
      return this.fail({ error: "pull-failed", message: String(err) }, 1);
    }
  }

  /** The Ever One settings source for a repo linked to Ever One with a resolvable key, else undefined. */
  private async hostedSettingsSource(cwd: string): Promise<HostedSettingsSource | undefined> {
    const link = (await readEverYml(cwd)).link;
    if (link?.project === undefined || !isEverOneTarget(link.target)) return undefined;
    const session = await hostedSession(this.everOneDeps);
    if (session === null) return undefined;
    const client = hostedClient(session, this.everOneDeps);
    const project = link.project;
    return {
      // By-name references only (no `resolve`) — values stay in Ever One (Principle 9). A 404 and a
      // signed-out key surface as the typed `EverOneApiError`s the verb maps above.
      async fetch(env) {
        const settings = await client.projectSettings(project, env !== undefined ? { env } : {});
        return settings === null ? null : normalizeHostedSettings(settings);
      },
    };
  }

  /** The Ever One credential store / env / fetch the hosted pull uses (tests inject fakes). */
  public everOneDeps: EverOneDeps = {};
}
