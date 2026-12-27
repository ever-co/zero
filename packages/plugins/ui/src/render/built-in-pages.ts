/**
 * The built-in `DashboardPage` descriptors — the three existing workspace projectors
 * (`renderProjectList` / `renderSettings` / `renderProjectView`) plus the single-project view,
 * wrapped declaratively so `serve.ts` resolves them THROUGH the registry (spec 048 FR-002).
 *
 * BYTE-EQUIVALENCE (FR-002): each descriptor's `project(ctx)` calls the SAME projector function
 * with the SAME inputs the old `view(route)` if/else passed, so the rendered page BODY is
 * byte-equivalent to before the registry swap (the registry-derived `nav` chrome region FR-033
 * prepends is a SEPARATE additive region, asserted independently — see render-nav.ts). Built-ins
 * read `ctx.data` (the resolved workspace model) UNCHANGED and never call `ctx.resolve` (FR-032,
 * NFR-002); they register FIRST so a contribution cannot shadow `/`, `/settings`, or
 * `/projects/<name>` (FR-006).
 */

import {
  renderProjectList,
  renderProjectView,
  renderSettings,
} from './render-dashboard.js';
import { renderSingleProjectView } from './render-single-project.js';
import type { SingleProjectModel } from '../model/single-project.js';
import type { ProjectDataRepo, Workspace } from '../workspace/model.js';
import { BUILT_IN_PLUGIN, createPageRegistry } from './page-registry.js';
import type { DashboardPage, DashboardPageRegistry } from './page-registry.js';

/**
 * Matches a project view route `/projects/<name>`; capture group 1 is the (encoded) project name.
 * The SAME pattern serve.ts historically matched inline — now a declarative page route (FR-005).
 */
export const PROJECT_ROUTE_PATTERN = /^\/projects\/([^/]+)$/;

/** The dependencies the built-in workspace pages read at render time (late-bound — cache-aware). */
export interface BuiltInPageDeps {
  /** The CURRENT workspace model (re-read after registry-mutating actions — serve.ts's cache). */
  getWorkspace(): Workspace;
  /** The console socket URL for a project (a live session's tokenised URL, or the bare relay URL). */
  socketUrlFor(name: string): string;
  /** The probed data-repo access state for a project, when one has been computed (R4). */
  dataRepoFor?(name: string): ProjectDataRepo | undefined;
}

/**
 * The three built-in workspace pages, in the registry order the old if/else encoded:
 * `/` (projects) → `/settings` → `/projects/<name>` (FR-002). Each carries nav metadata so the
 * FR-010 nav derives the built-in chrome (`/`, `/settings`, and the ACTIVE project route).
 */
export function builtInPages(deps: BuiltInPageDeps): DashboardPage[] {
  return [
    {
      id: 'projects',
      route: '/',
      title: 'Projects',
      nav: { group: 'Workspace', label: 'Projects', order: 1 },
      tier: 'cached',
      project: () => renderProjectList(deps.getWorkspace()),
    },
    {
      id: 'settings',
      route: '/settings',
      title: 'Settings',
      nav: { group: 'Workspace', label: 'Settings', order: 2 },
      tier: 'cached',
      project: () => renderSettings(deps.getWorkspace()),
    },
    {
      id: 'project',
      route: { pattern: PROJECT_ROUTE_PATTERN },
      title: 'Project',
      // Pattern-routed: surfaces in the nav only while ACTIVE (labelled with the project name).
      nav: { group: 'Workspace', label: 'Project', order: 3 },
      tier: 'live',
      project: (ctx) => {
        const name = ctx.param ?? '';
        const dataRepo = deps.dataRepoFor?.(name);
        return renderProjectView(deps.getWorkspace(), name, {
          socketUrl: deps.socketUrlFor(name),
          ...(dataRepo !== undefined ? { dataRepo } : {}),
        });
      },
    },
  ];
}

/** The dependencies of the single-project built-in page (`0 ui --project <repo>`). */
export interface SingleProjectPageDeps {
  /** The single-project model being served. */
  getModel(): SingleProjectModel;
  /** The console socket URL for the model's project. */
  socketUrlFor(name: string): string;
}

/**
 * The single-project built-in page: EVERY route resolves to the one project's view (the historical
 * single-mode behaviour, unchanged). No nav metadata — a single-page surface composes no chrome,
 * so the served single-project HTML stays byte-identical (FR-002/FR-033 backward-compat).
 */
export function builtInSingleProjectPage(deps: SingleProjectPageDeps): DashboardPage {
  return {
    id: 'single-project',
    // A catch-all with NO capture group (param stays undefined) — mirrors "every route resolves
    // to the one project's view".
    route: { pattern: /^\/.*$/ },
    title: 'Project',
    tier: 'live',
    project: () => {
      const model = deps.getModel();
      return renderSingleProjectView(model, { socketUrl: deps.socketUrlFor(model.name) });
    },
  };
}

/** Build a registry pre-seeded with the built-in WORKSPACE pages (built-ins FIRST — FR-006). */
export function builtInRegistry(deps: BuiltInPageDeps): DashboardPageRegistry {
  const registry = createPageRegistry();
  for (const page of builtInPages(deps)) registry.add(page, BUILT_IN_PLUGIN);
  return registry;
}

/** Build a registry pre-seeded with the SINGLE-PROJECT built-in page (built-ins FIRST — FR-006). */
export function builtInSingleProjectRegistry(deps: SingleProjectPageDeps): DashboardPageRegistry {
  const registry = createPageRegistry();
  registry.add(builtInSingleProjectPage(deps), BUILT_IN_PLUGIN);
  return registry;
}
