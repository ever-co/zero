/**
 * ops/deploy-store — the dependency-free LOCAL `DeployStore` (049-deployments, FR-006).
 *
 * The realization of the `TODO(M5)` render-store deferral (artifact.ts): a durable index of
 * `Deployment` rows persisted at `ever.output/deployments.json` — the ADDITIVE sibling of the
 * existing `ever.output/manifest.json` render index (artifact.ts readManifest). `ever.output/` is
 * NEVER committed to the data repo (Principle 1, 049 NFR-001); the index stores ADDRESSES + STATUS
 * only, never rendered content (FR-022).
 *
 * Behavior (049 FR-004/FR-020, NFR-006):
 *   - `record` appends a row (append-only at the row level; a new deploy event = a new row);
 *   - `update` applies a partial lifecycle transition via `applyDeploymentUpdate` (sticky-terminal:
 *     a terminal status never regresses; honesty: a fabricated url is rejected);
 *   - `list` returns rows NEWEST-FIRST, filtered by env/limit, and `[]` (never throws) when the
 *     index is missing/empty/corrupt — an empty history is a usable first-run state;
 *   - `get` rejects with the typed {@link DeploymentNotFoundError} for an unknown/pruned id —
 *     never a fabricated record.
 *
 * SWAP SEAM (FR-006, [NEEDS CLARIFICATION] shipped default, routed to Governance): this local store
 * is the creds-free default; a hosted provider-owned store replaces it behind the SAME `DeployStore`
 * interface without changing callers (Principle 8).
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";
import type {
  Deployment,
  DeploymentListFilter,
  DeploymentUpdate,
  DeployStore,
} from "./contracts.js";
import { applyDeploymentUpdate, assertHonestDeployment, DeploymentNotFoundError } from "./deployment.js";

/** The on-disk index path, relative to the project root (the sibling of `manifest.json`). */
export const DEPLOYMENTS_INDEX = path.join("ever.output", "deployments.json");

/** The on-disk shape of the index file (versioned so a future migration is recognizable). */
interface DeploymentsIndex {
  version: 1;
  deployments: Deployment[];
}

/** Read the index, or an empty one when missing/corrupt (empty-is-ok — 049 FR-004). */
async function readIndex(cwd: string): Promise<DeploymentsIndex> {
  const p = path.join(cwd, DEPLOYMENTS_INDEX);
  try {
    const raw = await fs.readFile(p, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (
      parsed &&
      typeof parsed === "object" &&
      Array.isArray((parsed as DeploymentsIndex).deployments)
    ) {
      return { version: 1, deployments: (parsed as DeploymentsIndex).deployments };
    }
  } catch {
    /* missing/corrupt index → empty (an honest first-run state, never a crash). */
  }
  return { version: 1, deployments: [] };
}

/** Write the index (creating `ever.output/` when absent). */
async function writeIndex(cwd: string, index: DeploymentsIndex): Promise<void> {
  const p = path.join(cwd, DEPLOYMENTS_INDEX);
  await fs.mkdir(path.dirname(p), { recursive: true });
  await fs.writeFile(p, JSON.stringify(index, null, 2) + "\n", "utf8");
}

/** Apply the list filter: env restriction + newest-first order + limit (049 FR-004/FR-011). */
function filterRows(
  rows: readonly Deployment[],
  filter: DeploymentListFilter,
): readonly Deployment[] {
  // The index is append-ordered (oldest first) — reverse for newest-first, exactly as
  // artifact.ts `listRenders` orders the render index.
  let out = [...rows].reverse();
  if (filter.env !== undefined) out = out.filter((d) => d.env === filter.env);
  if (filter.limit !== undefined && filter.limit >= 0) out = out.slice(0, filter.limit);
  return out;
}

/**
 * Create the dependency-free local {@link DeployStore} over `<cwd>/ever.output/deployments.json`.
 * Creds-free by construction: file IO only, no network, no cloud credential (049 FR-024).
 */
export function createLocalDeployStore(cwd: string): DeployStore {
  return {
    async record(deployment: Deployment): Promise<Deployment> {
      assertHonestDeployment(deployment); // never persist a fabricated url (NFR-006).
      const index = await readIndex(cwd);
      // Append-only at the row level: a duplicate id is an authoring error, not an overwrite.
      if (index.deployments.some((d) => d.id === deployment.id)) {
        throw new Error(
          `Deployment "${deployment.id}" is already recorded — a new deploy event is a NEW row (049).`,
        );
      }
      index.deployments.push(deployment);
      await writeIndex(cwd, index);
      return deployment;
    },

    async update(id: string, update: DeploymentUpdate): Promise<Deployment> {
      const index = await readIndex(cwd);
      const at = index.deployments.findIndex((d) => d.id === id);
      if (at === -1) throw new DeploymentNotFoundError(id);
      // Sticky-terminal + honesty are enforced by the shared transition helper (FR-020, NFR-006).
      const next = applyDeploymentUpdate(index.deployments[at]!, update);
      index.deployments[at] = next;
      await writeIndex(cwd, index);
      return next;
    },

    async list(filter: DeploymentListFilter): Promise<readonly Deployment[]> {
      const index = await readIndex(cwd);
      return filterRows(index.deployments, filter);
    },

    async get(id: string): Promise<Deployment> {
      const index = await readIndex(cwd);
      const found = index.deployments.find((d) => d.id === id);
      if (found === undefined) throw new DeploymentNotFoundError(id);
      return found;
    },
  };
}
