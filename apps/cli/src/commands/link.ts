/**
 * `0 link` — bind the local data repo to a hosted project on one-app.ever.co (FR-008; §70.5).
 *
 * Writes a `link:` block to ever.yml as a reviewable data diff. `0 link` and `0 pull` are DISTINCT
 * commands (the `vercel link` / `vercel pull` split): `link` binds the project; `pull` pulls its
 * settings + env into config. Only `0 link` + the deploy provider differ between self-host and
 * hosted (§70.5 line 4778).
 */

import { Flags } from "@oclif/core";
import { hostOrigin, isSignedOut, type Project } from "@ever-zero/ever-one";
import { EverCommand } from "../base-command.js";
import { resolveDeployOps, type CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { readEverYml } from "../ever-yml.js";
import { provisionWatch, type WatchProvisionDeps } from "../watch-provision.js";
import { hostedClient, hostedSession, isEverOneTarget, type EverOneDeps } from "../ops/ever-one-session.js";

export default class Link extends EverCommand {
  static override summary = "Bind the local repo to a hosted project on one-app.ever.co.";
  static override description =
    "Writes a `link:` block to ever.yml as a reviewable data diff binding this repo to a hosted " +
    "project. Distinct from `0 pull` (which pulls the project's settings + env into config). A " +
    "partial re-link keeps prior values for flags you omit (idempotent). With `--watch-data-repo` it " +
    "also PROVISIONS the data-repo `push` webhook + revalidation route on the resolved target so the " +
    "deployed site re-renders on every commit — creds-free it returns a PLAN of what would be wired (FR-018).";
  static override examples = [
    "0 link --project prj_abc123 --target prod",
    "0 link --project acme-careers          # Ever One: checked against your workspace, bound by slug",
    "0 link --watch-data-repo",
  ];
  static override flags = {
    project: Flags.string({ description: "the hosted project (Ever One: its slug or id)" }),
    target: Flags.string({ description: "the deploy target name" }),
    host: Flags.string({
      description: "the Ever One host (default: EVER_ONE_HOST, the last login's host, then one-app.ever.co)",
    }),
    "watch-data-repo": Flags.boolean({
      description:
        "provision the data-repo `push` webhook + revalidation route on the target (FR-018); " +
        "creds-free ⇒ report the plan",
      default: false,
    }),
  };

  /**
   * Test seam: the resolved host GitProvider webhook manager (§35) + secrets the watch provisioning
   * uses. Injected in tests so `--watch-data-repo` drives the REAL {@link provisionWatch} against a
   * fake GitProvider; unset in production ⇒ creds-free plan (the local floor exposes no control-plane).
   */
  public watchProvisionDeps?: WatchProvisionDeps;

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { flags } = await this.parse(Link);
    if (!ctx.isEverRepo) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }
    // Read the PRIOR binding (before the write) so `changed` reflects an actual delta. A flag
    // overrides; an absent flag keeps the prior value (a partial re-link doesn't clobber the rest).
    const prior = (await readEverYml(ctx.cwd)).link ?? {};
    // REAL local binding write: route through the ops layer's `link()` so the reviewable ever.yml
    // `link:` data diff is written in ONE place (deploy-ops). The no-flag path still performs the
    // local binding write (it preserves any prior binding); the live hosted auto-resolve from the
    // login token (when neither a flag NOR a prior binding is present) stays env-gated below.
    const binding: { project?: string; target?: string } = {};
    if (flags.project !== undefined) binding.project = flags.project;
    if (flags.target !== undefined) binding.target = flags.target;

    // HOSTED (Ever One parity R23/R108): when the target is Ever One's (or unset) and an Ever One key
    // resolves, the project is checked against the workspace (`GET /v1/projects`) and bound by SLUG —
    // Ever One looks projects up by slug only — with `target: ever`. With no `--project` and no prior
    // binding, a workspace with exactly one project binds it; otherwise the slugs are listed.
    let hosted: { host: string; projects?: readonly string[] } | undefined;
    const targetChoice = flags.target ?? prior.target;
    if (targetChoice === undefined || isEverOneTarget(targetChoice)) {
      let explicitHost: string | undefined;
      try {
        explicitHost = flags.host !== undefined ? hostOrigin(flags.host) : undefined;
      } catch (err) {
        return this.fail({ error: "invalid-host", host: flags.host, message: String(err) }, 2);
      }
      const wantsResolution = flags.project !== undefined || prior.project === undefined;
      let session: Awaited<ReturnType<typeof hostedSession>> = null;
      if (wantsResolution || explicitHost !== undefined) {
        try {
          session = await hostedSession(this.everOneDeps, explicitHost);
        } catch (err) {
          return this.fail({ error: "invalid-host", message: String(err), hint: "check EVER_ONE_HOST / --host" }, 2);
        }
      }
      // An explicit `--host` means "link against THAT Ever One" — never a silent unchecked local bind.
      if (explicitHost !== undefined && session === null) {
        return this.fail(
          { error: "not-logged-in", host: explicitHost, hint: `run \`0 login --host ${flags.host}\` first` },
          1,
        );
      }
      if (session !== null) {
        let projects: readonly Project[];
        try {
          projects = await hostedClient(session, this.everOneDeps).listProjects();
        } catch (err) {
          return this.fail(
            {
              error: isSignedOut(err) ? "signed-out" : "hosted-lookup-failed",
              host: session.host,
              message: String(err),
              hint: isSignedOut(err) ? "run `0 login` again" : "retry, or pass --target <other> to link without Ever One",
            },
            1,
          );
        }
        hosted = { host: session.host };
        if (flags.project !== undefined) {
          const wanted = flags.project.trim();
          const match = projects.find((p) => p.slug === wanted || p.id.toUpperCase() === wanted.toUpperCase());
          if (match === undefined) {
            return this.fail(
              { error: "unknown-project", project: wanted, host: session.host, projects: projects.map((p) => p.slug) },
              2,
            );
          }
          binding.project = match.slug;
          binding.target = flags.target ?? "ever";
        } else if (projects.length === 1) {
          binding.project = projects[0]!.slug;
          binding.target = flags.target ?? "ever";
        } else {
          hosted = { host: session.host, projects: projects.map((p) => p.slug) };
        }
      }
    }
    const ops = resolveDeployOps(ctx);
    const link = await ops.link(binding);
    // when nothing was provided AND nothing was bound, the live hosted resolution is still pending
    // (the no-flag, no-prior-binding path). That live half needs creds; the local write above is done.
    const needsResolution = link.project === undefined && link.target === undefined;

    // `--watch-data-repo` (FR-018 / FR-025): PROVISION the data-repo `push` webhook + revalidation
    // route on the resolved deploy target through the runtime `WatchProvisioner`. With a resolvable host
    // GitProvider (control-plane creds) it registers a REAL webhook; creds-free it returns a PLAN of
    // what WOULD be wired — never a silent fake (Principle 8). The decision layer is untouched.
    let watch: Awaited<ReturnType<typeof provisionWatch>> | undefined;
    if (flags["watch-data-repo"]) {
      watch = await provisionWatch(ctx, this.watchProvisionDeps);
    }

    return this.ok({
      phase: "link",
      link,
      changed: link.project !== prior.project || link.target !== prior.target,
      pendingHostedResolution: needsResolution,
      ...(hosted !== undefined ? { hosted } : {}),
      ...(watch !== undefined ? { watch } : {}),
    });
  }

  /** The Ever One credential store / env / fetch the hosted resolution uses (tests inject fakes). */
  public everOneDeps: EverOneDeps = {};
}
