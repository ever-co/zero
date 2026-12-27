/**
 * ops/default-deployments-provider — the creds-free DEFAULT `DeploymentsProvider` (049 FR-024).
 *
 * A READ-FIRST `DeploymentsProvider` implemented OVER THE LOCAL `DeployStore`
 * (`ever.output/deployments.json`): `list`/`get` over the locally-recorded rows, ZERO cloud
 * credentials — so a local project with recorded deploys SEES its history in `0 deployments` and on
 * the Deployments dashboard page, and a genuinely-empty store yields the honest `[]` empty state
 * (FR-004, NFR-005), never a hard "not provisioned" error.
 *
 * It is bound behind `DeploymentsProviderRef = defineToken('ever.deployments')` (@ever-zero/plugin) by
 * the `0` CLI plugin (`provides[DeploymentsProviderRef]`) and re-bound by `@ever-zero/plugin-ui` for the
 * dashboard's `ctx.resolve` seam; a hosted target's durable provider REPLACES it behind the same
 * token without changing the page or verb (Principle 8, FR-003/I9).
 *
 * READ-ONLY by design: `promote`/`rollback` are OMITTED (a read-only history provider is a valid,
 * complete provider — 049 I1); `current(env)` is computed from the local rows.
 *
 * CURRENT-POINTER (FR-010/FR-018 — [NEEDS CLARIFICATION] shipped default, routed to Governance):
 * `latest` = the newest `ready` row for the env; `current` = the alias target. The local store has
 * no live alias registry, so its honest approximation is: the newest `ready` row CARRYING an alias
 * (`aliasedAs` non-empty) when one exists, else `latest`. `rolledBack` is true when the two differ.
 */

import type {
  CurrentDeploymentPointer,
  DefaultLocalDeploymentsProvider,
  Deployment,
  DeploymentListFilter,
  DeployStore,
  Environment,
} from "./contracts.js";
import { createLocalDeployStore } from "./deploy-store.js";

/** How the default provider obtains its store: a project root (local default) or an explicit store. */
export interface DefaultDeploymentsProviderDeps {
  /** The project root whose `ever.output/deployments.json` backs the provider. */
  cwd?: string;
  /** An explicit store (tests / an alternative local store). Wins over `cwd`. */
  store?: DeployStore;
}

/**
 * Create the creds-free default `DeploymentsProvider` over the local `DeployStore` (049 FR-024).
 * `list` is newest-first + `[]`-when-empty (the store's contract); `get` rejects typed-not-found.
 */
export function createDefaultDeploymentsProvider(
  deps: DefaultDeploymentsProviderDeps,
): DefaultLocalDeploymentsProvider {
  const store = deps.store ?? createLocalDeployStore(deps.cwd ?? process.cwd());

  return {
    backedBy: "local-deploy-store",

    list(filter: DeploymentListFilter): Promise<readonly Deployment[]> {
      return store.list(filter);
    },

    get(id: string): Promise<Deployment> {
      return store.get(id);
    },

    async current(env: Environment): Promise<CurrentDeploymentPointer> {
      const rows = await store.list({ env });
      // Rows are newest-first. `latest` = the newest ready; `current` = the alias target — the
      // local approximation is the newest ready row that carries an alias, else `latest`.
      const ready = rows.filter((d) => d.status === "ready");
      const latest = ready[0] ?? null;
      const aliased = ready.find((d) => (d.aliasedAs?.length ?? 0) > 0) ?? null;
      const current = aliased ?? latest;
      return {
        env,
        current,
        latest,
        rolledBack: current !== null && latest !== null && current.id !== latest.id,
      };
    },
  };
}
