/**
 * @ever-zero/plugin-runtime-flue · run/deploy.ts — the OPT-IN deploy/sdk escalation.
 *
 * Role (044, FR-023/FR-007): when `runtime.flue.mode: deploy` (or an explicit `route` opt-in) is set,
 *   the scaffold emits `export const route` (gen/agent-skeleton.ts) and this leg wires Flue's deploy
 *   targets (Node/Cloudflare/GitHub Actions/GitLab CI/Daytona/Render) + `@flue/sdk` through
 *   `DeployTargetRef`. Honest provisioning: a missing credential / base URL returns a typed `pending`
 *   that NAMES the missing key — never a fabricated URL (P11; the @ever-zero/deploy-vercel precedent).
 *   Default in-process emits NO `route` and changes NO default deploy target.
 *
 * Implemented (T032). Creds-free + offline-deterministic: the credential check + the post-deploy base
 *   URL are INJECTED (by name); no @flue/sdk import and no network here (the real deploy run supplies
 *   the base URL, which the plugin NEVER invents).
 */

import type { FlueProvisioning, FlueRunMode, FlueDeployTarget } from "../contracts.js";

/**
 * The deploy credential each target requires, BY NAME (P9). The default-in-process leg needs none.
 * These are the env-var NAMES the host resolves; the plugin never holds a value.
 */
export const FLUE_DEPLOY_SECRET_BY_TARGET: Readonly<Record<FlueDeployTarget, string>> = Object.freeze(
  {
    node: "FLUE_DEPLOY_TOKEN",
    cloudflare: "CLOUDFLARE_API_TOKEN",
    "github-actions": "GITHUB_TOKEN",
    "gitlab-ci": "GITLAB_TOKEN",
    daytona: "DAYTONA_API_KEY",
    render: "RENDER_API_KEY",
  },
);

/** The context the deploy leg inspects — all by NAME / injected (creds-free, no @flue/sdk, no network). */
export interface FlueDeployContext {
  /** The resolved run mode (`in-process` default; `deploy`/`sdk` opt-in). */
  readonly mode: FlueRunMode;
  /** The deploy target (required when `mode === 'deploy'`). */
  readonly deployTarget?: FlueDeployTarget;
  /** Resolve a secret by NAME; a blank value is treated as ABSENT (NFR-002). */
  readonly secret: (name: string) => string | undefined;
  /**
   * The HONEST post-deploy base URL, supplied by the real deploy run (never invented by the plugin).
   * Absent ⇒ the deploy has not produced a URL yet (`pending`, `deploy-not-run`).
   */
  readonly resolveBaseUrl?: () => string | undefined;
}

/** True when a secret value is present and non-blank (a blank value is ABSENT; NFR-002). */
function present(value: string | undefined): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Escalate to the opt-in deploy/sdk leg and report HONEST provisioning status. The in-process default
 * needs none of this (returns `pending` / `deploy-not-run`). For `deploy`: the required credential is
 * checked BY NAME (a blank value is absent) — a missing credential returns `pending` / `creds-missing`
 * NAMING the absent key; a present credential plus a real post-deploy base URL returns `provisioned`
 * carrying that URL. The plugin NEVER fabricates a deploy URL (P11).
 */
// eslint-disable-next-line @typescript-eslint/require-await -- contract is async; the deploy run is injected
export async function escalateToDeploy(ctx: FlueDeployContext): Promise<FlueProvisioning> {
  if (ctx.mode !== "deploy") {
    // In-process / sdk default: no deploy was run, so there is nothing provisioned (never a fake URL).
    return { status: "pending", reason: "deploy-not-run" };
  }

  const target = ctx.deployTarget ?? "node";
  const credName = FLUE_DEPLOY_SECRET_BY_TARGET[target];
  if (!present(ctx.secret(credName))) {
    // Honest: NAME the missing credential; never a fabricated URL.
    return { status: "pending", reason: "creds-missing", missing: [credName] };
  }

  const baseUrl = ctx.resolveBaseUrl?.();
  if (!present(baseUrl)) {
    // Creds present but the deploy has not produced a base URL yet — never invent one.
    return { status: "pending", reason: "deploy-not-run" };
  }

  return { status: "provisioned", baseUrl: baseUrl as string };
}
