/**
 * ever-zero-cli — the `0 link --watch-data-repo` / `0 watch` PROVISIONING bridge (spec 031, FR-018/FR-025).
 *
 * Wires the CLI to the runtime `WatchProvisioner` (`@ever-zero/runtime`): it maps the declaratively-selected
 * deploy target (`ctx.deployTargetType`) onto a `WatchTarget`, resolves the deployment base URL + the two
 * watch secret REFS (BY NAME — FR-014), and invokes `provision()` to REGISTER the data-repo `push`
 * webhook + wire the revalidation route so the operator hand-plumbs none of it (FR-018).
 *
 * The DECISION layer lives in `@ever-zero/runtime`; the CLI never names a concrete deploy vendor (CON-001,
 * Principle 8). The webhook manager is the resolved host GitProvider's `webhooks` capability (§35),
 * supplied through `deps.manager`. The CLI's default LOCAL git floor exposes NO control-plane, so with
 * no host provider wired the provisioning DEGRADES to a PLAN (`planned: true`) describing what would be
 * wired — creds-free, never a silent fake (CLAUDE.md "never silently fake a live capability").
 */

import { WatchProvisioner, type WebhookManager, type WatchTarget } from "@ever-zero/runtime";
import type { CommandContext } from "./kernel-bridge.js";

/** The canonical Ever Zero revalidation route path every deploy target owns (the `*_REVALIDATE_ROUTE` const). */
export const EVER_REVALIDATE_ROUTE = "/__ever/revalidate" as const;

/** The two watch secret REFS the provisioning registers BY NAME (FR-014, NFR-005). */
export const EVER_WATCH_SECRETS = {
  bypassTokenRef: "EVER_REVALIDATE_BYPASS_TOKEN",
  deployHookUrlRef: "VERCEL_DEPLOY_HOOK_URL",
} as const;

/**
 * The injectable seam the watch provisioning uses. In production it is UNSET (the local git floor has
 * no control-plane), so provisioning returns a plan. A host GitProvider (or a test fake) supplies
 * `manager`; a bound deployment supplies its `deploymentBaseUrl`.
 */
export interface WatchProvisionDeps {
  /** The resolved host GitProvider webhook manager (§35). Absent ⇒ a plan (creds-free). */
  readonly manager?: WebhookManager;
  /** The deployed project's base URL (where the revalidation route lives). Defaults to a local placeholder. */
  readonly deploymentBaseUrl?: string;
  /** Whether a host Deploy Hook (structural re-bake) is configured. Defaults to secret-ref presence. */
  readonly deployHookConfigured?: boolean;
}

/** The provisioning outcome surfaced on the `0 link` / `0 watch` result. */
export interface WatchProvisionReport {
  readonly target: WatchTarget;
  readonly webhookId: string | null;
  readonly nativeGithubApp: boolean;
  readonly revalidationRoutePath: string;
  readonly deployHookRegistered: boolean;
  /** `true` ⇒ a PLAN (no manager resolvable / capability absent), not a live registration. */
  readonly planned: boolean;
  readonly receiverUrl: string;
}

/**
 * Map the declaratively-selected deploy target TYPE (`ctx.deployTargetType`) onto a `WatchTarget`.
 * Unknown / OSS-default types fall back to `node` — the self-hosted VPS receiver path (§15.3 d). The
 * CLI names no concrete vendor beyond this transport-selection map (CON-001).
 */
export function toWatchTarget(deployTargetType: string): WatchTarget {
  switch (deployTargetType) {
    case "vercel":
      return "vercel";
    case "cloudflare":
      return "cloudflare";
    case "ever.co":
      return "ever.co";
    default:
      return "node";
  }
}

/**
 * Provision the data-repo watch transport for the resolved target (FR-018/FR-025). Resolves the target
 * + base URL + secret refs, then delegates to the runtime `WatchProvisioner`. Returns a live
 * registration (a real `webhookId`) when a host webhook manager is supplied, or a PLAN otherwise.
 */
export async function provisionWatch(
  ctx: CommandContext,
  deps?: WatchProvisionDeps,
): Promise<WatchProvisionReport> {
  const target = toWatchTarget(ctx.deployTargetType);
  const provisioner = new WatchProvisioner();
  // A creds-free default base URL keeps the receiver URL well-formed for the PLAN; a bound deployment
  // (or a test) supplies the real one. The value is only used to compose the receiver URL string.
  const deploymentBaseUrl = deps?.deploymentBaseUrl ?? "http://localhost";

  const result = await provisioner.provision({
    target,
    deploymentBaseUrl,
    revalidationRoutePath: EVER_REVALIDATE_ROUTE,
    secrets: EVER_WATCH_SECRETS,
    ...(deps?.manager !== undefined ? { manager: deps.manager } : {}),
    ...(deps?.deployHookConfigured !== undefined
      ? { deployHookConfigured: deps.deployHookConfigured }
      : {}),
  });

  return {
    target,
    webhookId: result.webhookId,
    nativeGithubApp: result.nativeGithubApp,
    revalidationRoutePath: result.revalidationRoutePath,
    deployHookRegistered: result.deployHookRegistered,
    planned: result.planned,
    receiverUrl: result.receiverUrl,
  };
}
