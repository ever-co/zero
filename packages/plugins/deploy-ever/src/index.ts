/**
 * @ever-zero/deploy-ever — the Ever One DeployTarget plugin: `0 deploy` ships to Ever One's managed
 * runtime (Ever One parity R150/R151; Ever One plan §3.10, spec 012 §4).
 *
 * Selected by `ever.yml` `deploy: ever` or `link.target: ever` (what `0 link` writes for an Ever One
 * project, and what Ever One itself writes). It provides:
 *   1. the `ever` DeployTarget behind `DeployTargetRef` (the kernel `deploy` hook / `/deploy`);
 *   2. the CLI's verb-facing `DeployTargetOps` behind `@ever-zero/cli:deploy-target-ops`, so
 *      `0 deploy [--prod] [--ref <branch|pr:N>]`, `0 promote`, `0 rollback`, `0 inspect`, `0 logs`
 *      and `0 domains` act on the hosted project.
 *
 * Both resolve the project from `ever.yml` `link.project` and the key from `EVER_ONE_TOKEN` (for its
 * host) or the stored `0 login`, LAZILY on first use — constructing the plugin touches nothing.
 * Hosts: production `<project>.sites.example`, other environments `<project>-<env>.sites.example`, a preview
 * with a ref `<project>-<ref>.sites.example` — the URL is Ever One's answer, never guessed here.
 *
 * Adding this target needs no core edit (spec 010 FR-015 — the `DeployTargetRef` token seam).
 */

import { definePlugin, defineToken, DeployTargetRef, type ProviderRef } from "@ever-zero/plugin";
import type { DeployContext, DeployResult, DeployTarget } from "@ever-zero/core";

import {
  EVER_ONE_NEEDS,
  EVER_ONE_TIERS,
  createEverOneHosted,
  type EverOneDeployTargetOps,
  type EverOneHosted,
  type EverOneHostedOptions,
} from "./hosted.js";

/**
 * The CLI's verb-facing `DeployTargetOps` token, minted BY ID (a plugin never imports the host —
 * the vendored-contract convention; `@ever-zero/deploy-node` does the same). KEEP IN SYNC with
 * `apps/cli/src/ops/deploy-ops.ts#DeployTargetOpsRef`.
 */
export const DeployTargetOpsRef: ProviderRef<EverOneDeployTargetOps> = defineToken<EverOneDeployTargetOps>(
  "@ever-zero/cli:deploy-target-ops",
);

/**
 * A hosted bundle created on first use (for the process's working directory — the `0` verb's data
 * repo), then reused. A failure (not linked / not logged in) is NOT cached, so a later call after
 * `0 link` / `0 login` succeeds.
 */
export function lazyHosted(opts: () => EverOneHostedOptions): () => Promise<EverOneHosted> {
  let pending: Promise<EverOneHosted> | undefined;
  return () => {
    if (pending === undefined) {
      pending = createEverOneHosted(opts()).catch((err: unknown) => {
        pending = undefined;
        throw err;
      });
    }
    return pending;
  };
}

/** The `DeployTargetOps` the plugin binds: every verb resolves the hosted bundle lazily. */
export function lazyEverOneOps(hosted: () => Promise<EverOneHosted>): EverOneDeployTargetOps {
  return {
    hosted: true,
    deploy: async (render, flags) => (await hosted()).ops.deploy(render, flags),
    promote: async (id) => (await hosted()).ops.promote(id),
    rollback: async (id) => (await hosted()).ops.rollback(id),
    repointStatus: async () => (await hosted()).ops.repointStatus(),
    async *logs(o) {
      yield* (await hosted()).ops.logs(o);
    },
    inspect: async (id, o) => (await hosted()).ops.inspect(id, o),
    domains: async (action, domain) => (await hosted()).ops.domains(action, domain),
    alias: async (deployment, domain) => (await hosted()).ops.alias(deployment, domain),
    list: async (filter) => (await hosted()).ops.list(filter),
    get: async (id) => (await hosted()).ops.get(id),
  };
}

/** The rich `DeployTarget` the plugin binds (the kernel `deploy` hook): lazy, like the ops. */
export function lazyEverOneTarget(hosted: () => Promise<EverOneHosted>): DeployTarget {
  return {
    name: "ever",
    tiers: EVER_ONE_TIERS,
    cacheDriver: "fs",
    needs: EVER_ONE_NEEDS,
    deploy: async (ctx: DeployContext): Promise<DeployResult> => (await hosted()).target.deploy(ctx),
  };
}

/**
 * The whole hosted bundle, LAZY (ops · target · deployments · logs · domains): every member resolves
 * the project + session on first use and surfaces `NotLinkedToEverOneError` /
 * `EverOneNotLoggedInError` from the call that needed them. The `0` CLI wires this for a repo linked
 * to Ever One (its `link.target` / `deploy:` is `ever`).
 */
export function lazyEverOneBundle(opts: EverOneHostedOptions): {
  ops: EverOneDeployTargetOps;
  target: DeployTarget;
  deployments: EverOneHosted["deployments"];
  logs: EverOneHosted["logs"];
  domains: EverOneHosted["domains"];
} {
  const h = lazyHosted(() => opts);
  return {
    ops: lazyEverOneOps(h),
    target: lazyEverOneTarget(h),
    deployments: {
      list: async (f) => (await h()).deployments.list(f),
      get: async (id) => (await h()).deployments.get(id),
      current: async (env) => (await h()).deployments.current(env),
      promote: async (id) => (await h()).deployments.promote(id),
      rollback: async (id) => (await h()).deployments.rollback(id),
    },
    logs: {
      query: async (q) => (await h()).logs.query(q),
      async *tail(q) {
        yield* (await h()).logs.tail(q);
      },
    },
    domains: {
      add: async (name, o) => (await h()).domains.add(name, o),
      list: async () => (await h()).domains.list(),
      verify: async (name) => (await h()).domains.verify(name),
      attach: async (name, ids) => (await h()).domains.attach(name, ids),
      detach: async (name, ids) => (await h()).domains.detach(name, ids),
      remove: async (name) => (await h()).domains.remove(name),
    },
  };
}

const hosted = lazyHosted(() => ({ cwd: process.cwd() }));

export default definePlugin({
  name: "@ever-zero/deploy-ever",
  apply: "deploy",
  provides: [
    // (1) the rich DeployTarget (one winner per environment, §32)
    { ref: DeployTargetRef, impl: lazyEverOneTarget(hosted) },
    // (2) the CLI's verb-facing ops (deploy · promote · rollback · inspect · logs · domains · alias)
    { ref: DeployTargetOpsRef, impl: lazyEverOneOps(hosted) },
  ],
  hooks: {
    deploy: async (ctx): Promise<void> => {
      const bag = ctx as Record<string, unknown> | undefined;
      if (!bag || typeof bag["env"] !== "string") {
        throw new Error("0 deploy: no deploy context. Configure `deploy: ever` (or `link.target: ever`) in ever.yml.");
      }
      await (await hosted()).target.deploy(bag as unknown as DeployContext);
    },
  },
});

// --- Public re-exports ---------------------------------------------------------------------------
export {
  createEverOneHosted,
  readLink,
  toOpsDeployment,
  toLogEntry,
  toDomain,
  EVER_ONE_TIERS,
  EVER_ONE_NEEDS,
  NotLinkedToEverOneError,
  UnsupportedOnEverOneError,
  EverOneDeployFailedError,
} from "./hosted.js";
export type {
  EverOneHosted,
  EverOneHostedOptions,
  EverOneDeployTargetOps,
  EverOneDeploymentsProvider,
  EverOneDeployOutcome,
  OpsDeployFlags,
  OpsImmutableRender,
  OpsDeployment,
  OpsCurrentPointer,
  OpsInspectReport,
  OpsRenderTrace,
  OpsEnvironment,
} from "./hosted.js";
export { resolveDeployRef, toGitRef, assertValidRef, gitCurrentBranch, InvalidRefError } from "./ref.js";
// --- Ever One parity R73/R101: the hosted `0 ui` (token + the header-scoped narrowing port) ---
export {
  everOneUiHosting,
  everOneAuthorizationPort,
  WeakUiTokenError,
  EVER_ONE_PROJECT_HEADER,
  EVER_ONE_VIEWER_HEADER,
  EVER_UI_TOKEN_ENV,
  EVER_PROJECT_ENV,
  EVER_ONE_UI_PAGE_IDS,
} from "./ui-hosting.js";
export type { EverOneUiHosting, HostedAuthorizationPort, HostedViewerScope } from "./ui-hosting.js";
export type { ResolvedRef, RefSource, RefProvider, ResolveDeployRefInput } from "./ref.js";

/** Package version marker (pre-alpha), parity with sibling @ever-zero/* packages. */
export const VERSION = "0.1.0";
