/**
 * `0 deployments [--env] [--project] [--limit] [--json]` (alias `0 list`) — enumerate the recorded
 * deployment EVENTS newest-first (049-deployments FR-011/FR-023; closes the spec-034 open question
 * "0 redeploy/0 list parity"). Read-only, deterministic, scriptable: machine-readable output, a
 * stable exit code, and NO interactive prompt (NFR-002, Principle 3).
 *
 * Resolves the READ-FIRST `DeploymentsProvider` (`DeploymentsProviderRef = 'ever.deployments'`) —
 * a hosted provider when one is bound, else the CREDS-FREE DEFAULT over the local
 * `ever.output/deployments.json` store (FR-024) — and prints each row's TWO AXES distinctly: the
 * build lifecycle `status` AND the url-knowledge state (`url` when actually known, else an honest
 * `pending (<reason>)` — never a fabricated link, NFR-006, FR-021).
 *
 * States (FR-004/FR-007/FR-013, NFR-005):
 *   - rows           → exit 0, newest-first;
 *   - empty history  → exit 0, `deployments: []` + "no deployments yet" (a usable first-run state);
 *   - no provider    → exit 0, `configured: false` + a clear "deployments not configured" note;
 *   - not an Ever Zero repo → exit 2 (`not-an-ever-repo`), mirroring the other deploy-family verbs.
 */

import { Flags } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import { resolveEverOneHosted, resolveDeploymentsProvider, type CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import type { Deployment, DeploymentListFilter, Environment } from "../ops/contracts.js";

/** One printed row — the union's display projection (BOTH axes kept distinct, FR-021). */
export interface DeploymentRow {
  readonly id: string;
  readonly env: string;
  readonly target: string;
  /** The build lifecycle axis (queued|building|ready|error|canceled|unknown). */
  readonly status: string;
  /** The url-knowledge axis: the real url when KNOWN, else `pending (<reason>)` (NFR-006). */
  readonly url: string;
  readonly createdAt: string;
  readonly readyAt?: string;
  readonly source: string;
  readonly renderId: string;
  readonly commit: string;
}

/** Project a Deployment into its honest display row (the single row mapping, FR-021/NFR-006). */
export function toDeploymentRow(d: Deployment): DeploymentRow {
  const url =
    d.url ??
    (d.provisioning?.status === "pending" ? `pending (${d.provisioning.reason})` : "pending");
  return {
    id: d.id,
    env: d.env,
    target: d.target,
    status: d.status,
    url,
    createdAt: d.createdAt,
    ...(d.readyAt !== undefined ? { readyAt: d.readyAt } : {}),
    source: d.source,
    renderId: d.render.id,
    commit: d.render.commit,
  };
}

export default class Deployments extends EverCommand {
  static override summary = "List recorded deployments newest-first (env, status, url, commit).";
  static override description =
    "Enumerates the persisted deployment events — environment, shipped commit, build status, host " +
    "url (or an honest pending state), timestamps, and source — newest-first, from the resolved " +
    "DeploymentsProvider (the creds-free local ever.output/deployments.json store by default). " +
    "Read-only, deterministic, scriptable (049 FR-011/FR-023).";
  static override aliases = ["list"];
  static override examples = [
    "0 deployments",
    "0 deployments --env production",
    "0 deployments --limit 5 --json",
    "0 list",
  ];
  static override flags = {
    env: Flags.string({
      description: "restrict to one environment: production | preview | development",
      options: ["production", "preview", "development"],
    }),
    project: Flags.string({
      description: "restrict to one project (single-project installs may ignore this)",
    }),
    limit: Flags.integer({ description: "maximum number of rows (newest-first)" }),
    json: Flags.boolean({ description: "machine-readable output", default: false }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { flags } = await this.parse(Deployments);
    if (!ctx.isEverRepo) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }

    // Resolve the read-first provider (hosted winner or the creds-free local default). A resolution
    // failure is the honest "not configured" state — a clean exit, never an opaque crash (FR-007).
    let provider: ReturnType<typeof resolveDeploymentsProvider> | undefined;
    try {
      // A repo linked to Ever One lists the HOSTED history (Ever One parity R150); else the kernel winner
      // or the creds-free local default, as before.
      const hosted = await resolveEverOneHosted(ctx);
      provider = hosted !== undefined ? (hosted.deployments as ReturnType<typeof resolveDeploymentsProvider>) : resolveDeploymentsProvider(ctx);
    } catch {
      provider = undefined;
    }
    if (provider === undefined || typeof provider.list !== "function") {
      return this.ok({
        phase: "deployments",
        configured: false,
        deployments: [],
        note:
          provider === undefined
            ? "deployments not configured — no DeploymentsProvider resolved; deploy once (`0 deploy`) to record history."
            : "deployment listing not supported by the configured target (049 FR-013).",
      });
    }

    const filter: DeploymentListFilter = {
      ...(flags.env !== undefined ? { env: flags.env as Environment } : {}),
      ...(flags.project !== undefined ? { project: flags.project } : {}),
      ...(flags.limit !== undefined ? { limit: flags.limit } : {}),
    };
    try {
      const deployments = await provider.list(filter);
      const rows = deployments.map(toDeploymentRow);
      return this.ok({
        phase: "deployments",
        configured: true,
        count: rows.length,
        deployments: rows,
        ...(rows.length === 0 ? { note: "no deployments yet — `0 deploy` records the first one." } : {}),
      });
    } catch (err) {
      return this.fail({ error: "deployments-failed", message: String(err) }, 1);
    }
  }
}
