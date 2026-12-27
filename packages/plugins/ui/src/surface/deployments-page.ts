/**
 * deployments-page — the Deployments `DashboardPage` + detail page CONTRIBUTED through the spec-048
 * `UiSurfacePoint` (049-deployments FR-014/FR-015/FR-024; the in-source vendoring of
 * docs/specs/049-deployments/contracts/deployments-page.ts).
 *
 * The pages are registered via a {@link UiSurfaceContribution} — NOT hardcoded into `serve.ts`'s
 * router (049 I7): the plugin's `register(reg)` adds the
 * contribution to `UiSurfacePoint` and the `0 ui` host folds it into the `DashboardPageRegistry`
 * AFTER the built-ins, with `nav: { group: 'Project', label: 'Deployments' }` metadata so the page
 * ROUTES under `0 ui`, appears in the nav, and `GET /_ever/api/v1/pages` lists it (048 FR-024).
 *
 * DATA (049 FR-024 via 048 FR-032): each `project(ctx)` resolves ITS provider through the 048
 * `PageContext` seam — `ctx.resolve(DeploymentsProviderRef)` — NOT from the whole-workspace
 * `ctx.data`. The `0 ui` host binds the creds-free LOCAL {@link DeploymentsReadPort}
 * (./local-deployments.js, over `ever.output/deployments.json`) under the same `'ever.deployments'`
 * ref id, so a local project with recorded deploys SEES its real history with ZERO cloud
 * credentials; an unbound/ungranted/async provider degrades to the page's HONEST EMPTY STATE
 * (`table.emptyText`) — never a hard "not provisioned" error (FR-007, NFR-005).
 *
 * TIERS (NFR-003): the list page is `cached` (a deterministic store derivation); only the detail
 * page (the live `log-stream` mount) is `live`. Routes are stable + crawlable (`/deployments`,
 * `/deployments/<id>` — Principle 11). No iframe anywhere (Principle 6).
 */

import { DeploymentsProviderRef } from '@ever-zero/plugin';
import type { DashboardPage, PageContext, UiSurfaceContribution } from '../render/page-registry.js';
import { RenderTier } from '../render/render-dashboard.js';
import type { RenderedView } from '../render/render-dashboard.js';
import {
  DEPLOYMENT_DETAIL_ROUTE_PATTERN,
  DEPLOYMENTS_ROUTE,
  DEPLOYMENTS_NOT_CONFIGURED_TEXT,
  projectDeploymentDetail,
  projectDeploymentsList,
} from '../render/render-deployments.js';
import type {
  CurrentDeploymentPointerView,
  DeploymentDetailReadModel,
  DeploymentEnvironment,
  DeploymentRecordView,
  DeploymentsReadModel,
} from '../render/render-deployments.js';
import type { DeploymentsReadPort } from './local-deployments.js';

export { DEPLOYMENT_DETAIL_ROUTE_PATTERN, DEPLOYMENTS_ROUTE };

/**
 * Narrow a value to a SYNCHRONOUS (non-thenable) result. A Promise-returning provider read is
 * silenced (its eventual rejection is swallowed so a dropped async read never surfaces as an
 * unhandled rejection) and treated as unresolvable — the page degrades to its honest empty state
 * (the 048 shipped default; the sync request-path note on `DashboardPage.project`).
 */
function syncValue(out: unknown): unknown | undefined {
  if (out !== null && typeof (out as PromiseLike<unknown>)?.then === 'function') {
    void Promise.resolve(out as PromiseLike<unknown>).then(
      () => undefined,
      () => undefined,
    );
    return undefined;
  }
  return out;
}

/** The three environments the per-env summary tiles cover (§62). */
const ENVIRONMENTS: readonly DeploymentEnvironment[] = ['production', 'preview', 'development'];

/**
 * Duck-narrow whatever `ctx.resolve(DeploymentsProviderRef)` returned to the SYNCHRONOUS read
 * surface the local dashboard render path can use (048 note: the request path is synchronous — an
 * async provider degrades to the honest empty state, the 048 shipped default for an unresolvable
 * ref). Accepts the local {@link DeploymentsReadPort} (sync) and tolerates a provider whose `list`
 * happens to return an array synchronously.
 */
function syncRows(
  resolved: unknown,
  filter?: { env?: DeploymentEnvironment },
): readonly DeploymentRecordView[] | undefined {
  const port = resolved as Partial<DeploymentsReadPort> | null | undefined;
  if (!port || typeof port.list !== 'function') return undefined;
  try {
    const out = syncValue(port.list(filter) as unknown);
    return Array.isArray(out) ? (out as readonly DeploymentRecordView[]) : undefined;
  } catch {
    return undefined; // a throwing provider degrades exactly like an unbound one (048 FR-032).
  }
}

/** The shape of the OPTIONAL richer detail seam a host-bound provider MAY expose (049 FR-015). */
type DeploymentDetailInspect = NonNullable<DeploymentDetailReadModel['inspect']>;
interface DeploymentInspectPort {
  /** Inspect metadata (routes / tier mix / resolved providers) for a deployment — DeployTargetOps.inspect. */
  inspect?(id: string): DeploymentDetailInspect | PromiseLike<DeploymentDetailInspect> | undefined;
  /** A one-shot drain of DeployTargetOps.logs({deployment:id}) — the seed for the live log-stream. */
  logSeed?(id: string): readonly string[] | PromiseLike<readonly string[]> | undefined;
}

/**
 * 049 FR-015 (drain-on-attach seam): read the OPTIONAL `inspect(id)` metadata off the resolved port
 * SYNCHRONOUSLY. The creds-free LOCAL port does not expose it ⇒ `undefined` (the detail degrades to
 * the record fields, honestly). A host that binds a richer `DeployTargetOps`-backed port populates
 * the Inspect section. Duck-typed + fail-soft (a throwing/async read ⇒ undefined) — never a crash.
 */
function syncInspect(resolved: unknown, id: string): DeploymentDetailInspect | undefined {
  const port = resolved as DeploymentInspectPort | null | undefined;
  if (!port || typeof port.inspect !== 'function') return undefined;
  try {
    const out = syncValue(port.inspect(id) as unknown);
    return out && typeof out === 'object' ? (out as DeploymentDetailInspect) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 049 FR-015 (drain-on-attach seam): read the OPTIONAL one-shot `logSeed(id)` drain off the resolved
 * port SYNCHRONOUSLY, so the live `log-stream` mounts already-seeded with the deployment's recorded
 * provenance traces. Absent on the local port ⇒ `undefined` (an unseeded live mount). Fail-soft.
 */
function syncLogSeed(resolved: unknown, id: string): readonly string[] | undefined {
  const port = resolved as DeploymentInspectPort | null | undefined;
  if (!port || typeof port.logSeed !== 'function') return undefined;
  try {
    const out = syncValue(port.logSeed(id) as unknown);
    return Array.isArray(out) ? (out as readonly string[]) : undefined;
  } catch {
    return undefined;
  }
}

/** Compute the per-env current pointers from the resolved port (sync), or from the rows. */
function syncCurrent(
  resolved: unknown,
  rows: readonly DeploymentRecordView[],
): readonly CurrentDeploymentPointerView[] {
  const port = resolved as Partial<DeploymentsReadPort> | null | undefined;
  const pointers: CurrentDeploymentPointerView[] = [];
  for (const env of ENVIRONMENTS) {
    let pointer: CurrentDeploymentPointerView | undefined;
    if (port && typeof port.current === 'function') {
      try {
        const out = syncValue(port.current(env) as unknown);
        if (out && typeof out === 'object') pointer = out as CurrentDeploymentPointerView;
      } catch {
        /* degrade to the row-derived pointer below. */
      }
    }
    if (!pointer) {
      // Fallback: newest-ready from the already-fetched rows (FR-018 "falls back to newest ready").
      const latest = rows.find((d) => d.env === env && d.status === 'ready') ?? null;
      pointer = { env, current: latest, latest, rolledBack: false };
    }
    // Only surface tiles for environments that have (or had) something to say.
    if (pointer.current !== null || pointer.latest !== null) pointers.push(pointer);
  }
  return pointers;
}

/** Build the honest EMPTY read-model (unbound/async provider or a genuinely-empty store). */
function emptyModel(): DeploymentsReadModel {
  return { project: '', deployments: [], current: [] };
}

/**
 * The Deployments LIST page (049 FR-014): route `/deployments`, `tier: cached`, nav
 * `{ group: 'Project', label: 'Deployments' }`. `project(ctx)` resolves the provider via the 048
 * seam and delegates to the pure {@link projectDeploymentsList} projector.
 */
export function deploymentsPage(): DashboardPage {
  return {
    id: 'deployments',
    route: DEPLOYMENTS_ROUTE,
    title: 'Deployments',
    nav: { group: 'Project', label: 'Deployments', order: 1 },
    tier: 'cached',
    project(ctx: PageContext): RenderedView {
      const resolved = ctx.resolve(DeploymentsProviderRef);
      const rows = syncRows(resolved);
      if (rows === undefined) {
        // Unbound / ungranted / async / throwing provider ⇒ the HONEST NOT-CONFIGURED state (FR-016,
        // NFR-005; the 048 FR-032 shipped default) — DISTINCT from a bound-but-empty store's
        // DEPLOYMENTS_EMPTY_TEXT, mirroring the /logs page's two-state distinction. Never a hard error.
        return projectDeploymentsList(emptyModel(), { emptyText: DEPLOYMENTS_NOT_CONFIGURED_TEXT });
      }
      return projectDeploymentsList({
        project: '',
        deployments: rows,
        current: syncCurrent(resolved, rows),
      });
    },
  };
}

/**
 * The Deployment DETAIL page (049 FR-015): route `/deployments/<id>` (id percent-decoded by the
 * 048 registry), `tier: live` (it mounts the provenance `log-stream`). An unknown id or an
 * unresolved provider degrades to an honest not-found affordance (NFR-006) — never a crash.
 */
export function deploymentDetailPage(): DashboardPage {
  return {
    id: 'deployment-detail',
    route: { pattern: DEPLOYMENT_DETAIL_ROUTE_PATTERN },
    title: 'Deployment',
    tier: 'live',
    project(ctx: PageContext): RenderedView {
      const id = ctx.param ?? '';
      const resolved = ctx.resolve(DeploymentsProviderRef);
      const port = resolved as Partial<DeploymentsReadPort> | null | undefined;
      let deployment: DeploymentRecordView | undefined;
      if (port && typeof port.get === 'function') {
        try {
          const out = syncValue(port.get(id) as unknown);
          if (out && typeof out === 'object') deployment = out as DeploymentRecordView;
        } catch {
          deployment = undefined; // typed-not-found / throwing ⇒ the honest not-found view below.
        }
      }
      if (!deployment) {
        // The HONEST not-found/empty affordance (NFR-006): never a fabricated record, never a 500.
        return {
          route: ctx.route,
          title: 'Deployment',
          tier: RenderTier.Live,
          nodes: [
            { kind: 'heading', level: 1, text: 'Deployment' },
            {
              kind: 'alert',
              tone: 'warn',
              title: `Deployment "${id}" is not recorded.`,
              body: 'It may have been pruned, or no deploy has been recorded yet. See /deployments for the history.',
            },
          ],
        };
      }
      // 049 FR-015: when the resolved port ALSO exposes the richer ops seam (`inspect(id)` — routes/
      // tier mix/resolved providers — and a one-shot `logSeed(id)` drain of DeployTargetOps.logs),
      // fold that metadata into the detail model so the Inspect section + seeded log-stream render.
      // The creds-free LOCAL port (list/get/current only) does NOT expose these ⇒ the detail degrades
      // honestly to the record fields + an unseeded live mount (the live socket leg is a host wiring,
      // documented pending in quickstart §5). Duck-typed so the local port stays byte-identical.
      const inspect = syncInspect(resolved, id);
      const logSeed = syncLogSeed(resolved, id);
      return projectDeploymentDetail(
        {
          deployment,
          ...(inspect !== undefined ? { inspect } : {}),
          ...(logSeed !== undefined ? { logSeed } : {}),
        },
        { socketUrl: (name) => ctx.socketUrl(name) },
      );
    },
  };
}

/**
 * The `UiSurfaceContribution` bundling BOTH pages (049 I7): registered on the kernel's
 * `UiSurfacePoint` from the plugin's `register(reg)` (src/plugin.ts) and folded into the page
 * registry AFTER the built-ins — `serve.ts`'s router is NOT edited for this feature.
 */
export function deploymentsSurfaceContribution(): UiSurfaceContribution {
  return {
    plugin: '@ever-zero/plugin-ui',
    pages: [deploymentsPage(), deploymentDetailPage()],
  };
}
