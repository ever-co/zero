/**
 * local-deployments — the creds-free LOCAL deployments read port the dashboard binds behind
 * `DeploymentsProviderRef` (`'ever.deployments'`) for the 048 `ctx.resolve` seam (049 FR-024).
 *
 * `@ever-zero/plugin-ui` RE-BINDS the CLI's creds-free default for the dashboard: a SYNCHRONOUS
 * snapshot reader over the SAME local `ever.output/deployments.json` index the deploy chokepoint
 * writes (apps/cli ops/deploy-store.ts) — the local dashboard request path renders synchronously
 * (048 page-registry note), so the page-facing port exposes sync `list`/`get`/`current`. It reads
 * ADDRESSES + STATUS only, requires ZERO cloud credentials, and a missing/empty/corrupt index is
 * an honest `[]` (the page's `table.emptyText` first-run state — FR-004/FR-016, NFR-005), never a
 * hard error.
 *
 * SWAP SEAM (Principle 8): a hosted provider replaces this binding behind the SAME token id; a
 * binding whose reads are asynchronous degrades to the page's honest empty state (the 048 shipped
 * default for an unresolvable provider) until an async page dispatch lands.
 *
 * CURRENT-POINTER (FR-010/FR-018 shipped default): `latest` = newest `ready` row per env;
 * `current` = the alias target — locally approximated as the newest ready row CARRYING an alias,
 * else `latest`; `rolledBack` when they differ. Mirrors the CLI default provider exactly.
 */

import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import type {
  CurrentDeploymentPointerView,
  DeploymentEnvironment,
  DeploymentRecordView,
} from '../render/render-deployments.js';

/** The on-disk index the CLI's deploy chokepoint writes (the sibling of `manifest.json`). */
export const DEPLOYMENTS_INDEX_PATH = path.join('ever.output', 'deployments.json');

/** A filter for the local list read (env + limit; newest-first is the port's contract). */
export interface LocalDeploymentsFilter {
  readonly env?: DeploymentEnvironment;
  readonly limit?: number;
}

/**
 * The SYNCHRONOUS deployments read port the Deployments pages consume through `ctx.resolve`
 * (049 FR-024 via 048 FR-032). `list` is newest-first and `[]` when empty; `get` returns
 * `undefined` for an unknown id (the page renders its honest not-found state).
 */
export interface DeploymentsReadPort {
  list(filter?: LocalDeploymentsFilter): readonly DeploymentRecordView[];
  get(id: string): DeploymentRecordView | undefined;
  current(env: DeploymentEnvironment): CurrentDeploymentPointerView;
}

/** Keep only rows that structurally look like deployment records (a corrupt row never crashes). */
function isRecord(value: unknown): value is DeploymentRecordView {
  const d = value as DeploymentRecordView | null;
  return (
    d !== null &&
    typeof d === 'object' &&
    typeof d.id === 'string' &&
    typeof d.env === 'string' &&
    typeof d.status === 'string' &&
    typeof d.createdAt === 'string' &&
    d.render !== null &&
    typeof d.render === 'object' &&
    typeof d.render.id === 'string'
  );
}

/** Read the local index synchronously; missing/corrupt ⇒ `[]` (honest first-run, never a crash). */
function readRows(cwd: string): readonly DeploymentRecordView[] {
  try {
    const raw = readFileSync(path.join(cwd, DEPLOYMENTS_INDEX_PATH), 'utf8');
    const parsed = JSON.parse(raw) as { deployments?: unknown };
    if (Array.isArray(parsed?.deployments)) {
      return parsed.deployments.filter(isRecord);
    }
  } catch {
    /* missing/corrupt index → empty history. */
  }
  return [];
}

/**
 * Create the creds-free local {@link DeploymentsReadPort} over `<cwd>/ever.output/deployments.json`.
 * The `0 ui` host binds it under the `'ever.deployments'` ref id (see command/ui-command.ts), so a
 * local project with recorded deploys SEES its history with zero credentials (049 FR-024).
 */
export function createLocalDeploymentsReadPort(cwd: string): DeploymentsReadPort {
  return {
    list(filter?: LocalDeploymentsFilter): readonly DeploymentRecordView[] {
      // The index is append-ordered (oldest first) — reverse for newest-first.
      let rows = [...readRows(cwd)].reverse();
      if (filter?.env !== undefined) rows = rows.filter((d) => d.env === filter.env);
      if (filter?.limit !== undefined && filter.limit >= 0) rows = rows.slice(0, filter.limit);
      return rows;
    },

    get(id: string): DeploymentRecordView | undefined {
      return readRows(cwd).find((d) => d.id === id);
    },

    current(env: DeploymentEnvironment): CurrentDeploymentPointerView {
      const rows = [...readRows(cwd)].reverse().filter((d) => d.env === env);
      const ready = rows.filter((d) => d.status === 'ready');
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
