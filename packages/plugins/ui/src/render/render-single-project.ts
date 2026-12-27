/**
 * Project a {@link SingleProjectModel} into the dashboard IR ({@link RenderedView}), mirroring the
 * Platform's single-project page layout (019 FR-010, single-project mode).
 *
 * Headless: this module returns IR only (the same `DashboardNode` union the workspace views use), so
 * it lowers to inert HTML / Solid / React downstream exactly as the registry views do. The console
 * is the lone live exception — present only when a token-gated `socketUrl` is supplied (so a cached,
 * no-socket render is a pure derivation of the model).
 *
 * Layout (top → bottom), matching the Platform `/projects/<id>` surface:
 *   heading(level 1, name) · status-badge · "Open data repo" button-link (external)
 *   [dangling] alert
 *   2-col grid: section("Data repository", detail-list) + section("Configuration", detail-list)
 *   [socketUrl] section("Console", console-mount)
 *   section("Or do it locally", clone + `0 ui` guidance)
 */

import type { DashboardNode } from './kit/catalog.js';
import { RenderTier, UNSET_PLACEHOLDER } from './render-dashboard.js';
import type { RenderedView } from './render-dashboard.js';
import { buildConnectionPanel } from './actions/contract.js';
import type {
  ConnectionCaps,
  ConnectionFacts,
  ConnectionRoutes,
  ConnectionScope,
} from './actions/contract.js';
import type { SingleProjectModel } from '../model/single-project.js';
import type { RepoPointer } from '../workspace/model.js';

/**
 * The OPTIONAL connection-panel inputs a host passes to gate + configure the editable Git connection
 * section. When ABSENT (the default), the view is byte-identical to before — the section is not
 * inserted at all (the additive regression guard). The CLI/single-project mode passes read-only caps;
 * the platform passes the caps it computed + the per-intent POST routes.
 */
export interface ConnectionSectionOptions {
  /** Per-intent availability + the read-only reason (omit `caps` entirely to suppress the section). */
  readonly caps: ConnectionCaps;
  /** Optional per-intent POST endpoints (omitted ⇒ the host must bind a live `ActionBinding`). */
  readonly routes?: ConnectionRoutes;
  /** Override the scope (defaults to `project` for a single-project view). */
  readonly scope?: ConnectionScope;
}

/** Options that influence a single-project render (the live console socket is the live exception). */
export interface SingleProjectViewOptions {
  /** A token-gated `ws://` console URL; when present the view is rendered at the Live tier. */
  readonly socketUrl?: string;
  /**
   * OPTIONAL editable-connection caps. ABSENT ⇒ the connection section is not rendered (byte-identical
   * to today). PRESENT ⇒ a connection-panel is inserted under the Data repository grid.
   */
  readonly connection?: ConnectionSectionOptions;
}

/**
 * Build the connection facts for a single project from its data-repo pointer + status/access. Pure
 * derivation — no network. The status maps the project lifecycle onto a connection status.
 */
function connectionFactsFor(model: SingleProjectModel): ConnectionFacts {
  const status: ConnectionFacts['status'] =
    model.access === 'unauthorized'
      ? 'unauthorized'
      : model.access === 'missing'
        ? 'missing'
        : 'connected';
  return {
    host: model.dataRepo.host,
    owner: model.dataRepo.owner,
    repo: model.dataRepo.repo,
    ...(model.defaultBranch !== undefined || model.dataRepo.ref !== undefined
      ? { branch: model.defaultBranch ?? model.dataRepo.ref }
      : {}),
    ...(model.visibility !== undefined ? { visibility: model.visibility } : {}),
    status,
    access: model.access,
  };
}

/**
 * Build the editable-connection SECTION node (a `section` wrapping a `connection-panel`) from the
 * given facts + caps via the PURE, SCOPE-AGNOSTIC {@link buildConnectionPanel} factory. The same
 * factory + this section serve BOTH a project data-repo (Feature (a)) and a workspace registry-repo
 * (Feature (c)) — the platform reuses this exact code for the workspace scope by passing
 * `scope: 'workspace'` + the workspace connection facts. Returns a single `DashboardNode`.
 */
export function renderConnectionSection(
  scope: ConnectionScope,
  connection: ConnectionFacts,
  opts: ConnectionSectionOptions,
): DashboardNode {
  const panel = buildConnectionPanel({
    scope,
    connection,
    caps: opts.caps,
    ...(opts.routes !== undefined ? { routes: opts.routes } : {}),
  });
  return {
    kind: 'section',
    title: 'Connection',
    description: 'The Git repository this is backed by — connect, change, or disconnect it.',
    body: [panel],
  };
}

/**
 * The default read-only caps a CLI/single-project caller uses: there is exactly one data repo, so
 * there is no connect/change/disconnect concept locally — the affordances are all unavailable with a
 * pointer to editing `ever.yml` / the git remote.
 */
export const CLI_READ_ONLY_CONNECTION_CAPS: ConnectionCaps = {
  canConnect: false,
  canChange: false,
  canDisconnect: false,
  readOnlyReason: 'one data repo has no connect/change concept; edit ever.yml / git remote',
};

/** Lifecycle status → a human label for the status badge. */
const STATUS_LABEL: Record<SingleProjectModel['status'], string> = {
  active: 'Active',
  provisioning: 'Provisioning',
  dangling: 'Dangling',
  archived: 'Archived',
};

/** Per-host base URL for building a browsable data-repo link from a {@link RepoPointer}. */
const HOST_BASE_URL: Readonly<Record<string, string>> = Object.freeze({
  github: 'https://github.com',
  gitlab: 'https://gitlab.com',
  bitbucket: 'https://bitbucket.org',
});

/**
 * Build a browsable URL for a data-repo pointer. Known hosts map to their web base; an unknown host
 * falls back to GitHub's base (the implicit default host) so the link is always well-formed.
 */
export function dataRepoUrl(pointer: RepoPointer): string {
  const base = HOST_BASE_URL[pointer.host] ?? HOST_BASE_URL.github;
  return `${base}/${pointer.owner}/${pointer.repo}`;
}

/** Format a repo pointer as `owner/repo`, prefixing a non-github host as `host:owner/repo`. */
const repoPath = (r: RepoPointer): string =>
  `${r.host && r.host !== 'github' ? `${r.host}:` : ''}${r.owner}/${r.repo}`;

/**
 * Project a single project into a {@link RenderedView}. Live (console-bearing) iff `opts.socketUrl`
 * is supplied, otherwise a cached derivation of the model.
 */
export function renderSingleProjectView(
  model: SingleProjectModel,
  opts: SingleProjectViewOptions,
): RenderedView {
  const nodes: DashboardNode[] = [
    { kind: 'heading', level: 1, text: model.name },
    { kind: 'status-badge', status: model.status, label: STATUS_LABEL[model.status] },
    {
      kind: 'button-link',
      label: 'Open data repo',
      href: dataRepoUrl(model.dataRepo),
      variant: 'outline',
      external: true,
    },
  ];

  if (model.status === 'dangling') {
    nodes.push({
      kind: 'alert',
      tone: 'error',
      title: "This project's data repo can't be reached",
      body: `Could not reach ${repoPath(model.dataRepo)}. Check the repo still exists and your access token is valid.`,
    });
  }

  // The two-card row: data repository facts + configuration, side by side.
  const dataRepoSection: DashboardNode = {
    kind: 'section',
    title: 'Data repository',
    body: [
      {
        kind: 'detail-list',
        rows: [
          { label: 'Repository', value: repoPath(model.dataRepo), href: dataRepoUrl(model.dataRepo) },
          { label: 'Host', value: model.dataRepo.host },
          { label: 'Default branch', value: model.defaultBranch ?? model.dataRepo.ref ?? UNSET_PLACEHOLDER },
          { label: 'URL', value: dataRepoUrl(model.dataRepo), href: dataRepoUrl(model.dataRepo) },
        ],
      },
    ],
  };

  const configSection: DashboardNode = {
    kind: 'section',
    title: 'Configuration',
    body: [
      {
        kind: 'detail-list',
        rows: [
          { label: 'Renderer', value: model.renderer },
          { label: 'Deploy target', value: model.deployTarget ?? UNSET_PLACEHOLDER },
          { label: 'Visibility', value: model.visibility ?? UNSET_PLACEHOLDER },
        ],
      },
    ],
  };

  nodes.push({ kind: 'grid', columns: 2, items: [dataRepoSection, configSection] });

  // The editable Git CONNECTION section — GATED by `opts.connection`. ABSENT ⇒ not inserted at all
  // (byte-identical to today, the additive regression guard). PRESENT ⇒ a connection-panel under the
  // Data repository grid. The CLI/single-project caller passes read-only caps; the platform passes
  // live caps + POST routes (Feature (a)). The factory is reused for the workspace scope (Feature (c)).
  if (opts.connection) {
    nodes.push(
      renderConnectionSection(
        opts.connection.scope ?? 'project',
        connectionFactsFor(model),
        opts.connection,
      ),
    );
  }

  if (opts.socketUrl) {
    nodes.push({
      kind: 'section',
      title: 'Console',
      body: [{ kind: 'console-mount', projectName: model.name, socketUrl: opts.socketUrl }],
    });
  }

  nodes.push({
    kind: 'section',
    title: 'Or do it locally',
    description: 'Run this project on your own machine — clone its data repo and start the dashboard.',
    body: [
      {
        kind: 'text',
        text: `git clone ${dataRepoUrl(model.dataRepo)} && cd ${model.dataRepo.repo} && 0 ui`,
      },
    ],
  });

  return {
    route: '/',
    title: model.name,
    tier: opts.socketUrl ? RenderTier.Live : RenderTier.Cached,
    nodes,
  };
}
