/**
 * Render the dashboard AS AN EVER ZERO APP: project the workspace model into the typed render IR (§67,
 * FR-010). The surface is produced from ever-workspace DATA + this package's kit/asset files only —
 * no UI code is read from the workspace repo (Principle 1, NFR-001) — and emits NO iframe
 * (Principle 6).
 *
 * Cache-first (Principle 4): the project-list and settings views are pure, deterministic
 * derivations of the workspace YAML and are tagged `RenderTier.Cached`; the project view's streamed
 * console is the live exception (a byte relay, not synthesised markup). This module returns IR only.
 *
 * M2 / FR-017 — WIRED (019): the framework's `RenderEngineRef` seam is now closed. When a
 * `RenderEngine` is resolved for the dashboard (threaded into `serve({ renderEngine })`), this IR is
 * streamed THROUGH it at REQUEST TIME over the runtime's two-layer cache + tiers — a real Ever Zero render,
 * cache-first with provenance (`render-through-engine.ts` + `dashboard-engine.ts`). The IR (catalog.ts)
 * is the stable seam; when NO engine is resolved the server falls back to the hand-rolled, byte-stable
 * inert-HTML serializer (`project-html.ts`), unchanged. HONEST CAVEAT (Principle 5): the default
 * `RenderEngineRef` provider (`@ever-zero/kit-html`) validates against its OWN json-render catalog, NOT this
 * package's `DashboardNode` catalog, so the DEFAULT engine driven here is the package's own
 * DashboardNode-catalog projector (`createDashboardEngine`) — a bespoke DashboardNode engine may still
 * be bound behind the same seam by a host.
 */
import { CATALOG } from './kit/catalog.js';
import type { DashboardNode } from './kit/catalog.js';
import { renderConnectionSection } from './render-single-project.js';
import type { ConnectionSectionOptions } from './render-single-project.js';
import type { ConnectionFacts } from './actions/contract.js';
import type { ProjectDataRepo, Workspace } from '../workspace/model.js';

/** Determinism/cache tier for a view — most dashboard views are cached derivations of YAML. */
export enum RenderTier {
  /** Static derivation, no inference. */
  Cached = 'cached',
  /** Live (the streamed console) — the earned exception. */
  Live = 'live',
}

/** A rendered view: the IR plus the tier it was produced at (for the cache key + perf checks). */
export interface RenderedView {
  readonly route: string;
  readonly title: string;
  readonly tier: RenderTier;
  readonly nodes: DashboardNode[];
}

/** The renderer used when neither the project nor the workspace declares one (Appendix L.3). */
export const DEFAULT_RENDERER = 'solid';

/** The placeholder shown for an unset deploy target / domain. */
export const UNSET_PLACEHOLDER = '—';

/** Implicit Git host that needs no prefix when formatting a repo pointer. */
const IMPLICIT_HOST = 'github';

/** Format a repo pointer as `owner/repo`, prefixing a non-default host as `host:owner/repo`. */
const repoPath = (r: { owner: string; repo: string; host?: string }): string =>
  `${r.host && r.host !== IMPLICIT_HOST ? `${r.host}:` : ''}${r.owner}/${r.repo}`;

/** Resolve a project's effective renderer: project → workspace default → {@link DEFAULT_RENDERER}. */
const effectiveRenderer = (ws: Workspace, p: { render?: { renderer?: string } }): string =>
  p.render?.renderer ?? ws.config.defaults?.renderer ?? DEFAULT_RENDERER;

/** Resolve a project's effective deploy target: project → workspace default → placeholder. */
const effectiveDeployTarget = (ws: Workspace, p: { deploy?: { target?: string } }): string =>
  p.deploy?.target ?? ws.config.defaults?.deployTarget ?? UNSET_PLACEHOLDER;

/** The data-repo access states, mapped to a badge tone + message (the table the view projects). */
const ACCESS_BADGE: Record<ProjectDataRepo['access'], { tone: 'ok' | 'warn' | 'error'; text: string }> =
  {
    ok: { tone: 'ok', text: 'data repo reachable' },
    unauthorized: { tone: 'warn', text: 'data repo: access denied (check your GitHub token)' },
    missing: { tone: 'error', text: 'data repo: not found or moved' },
  };

/** Build the data-repo access badge for a computed access state — distinct from a load failure. */
function dataRepoAccessBadge(access: ProjectDataRepo['access']): DashboardNode {
  // Fall back to the error tone for any unexpected value so the view never renders an untyped badge.
  const { tone, text } = ACCESS_BADGE[access] ?? ACCESS_BADGE.missing;
  return { kind: 'badge', tone, text };
}

/**
 * The project-list view — one card per registry entry (or a first-run empty state). A pure,
 * deterministic derivation of the workspace YAML → `RenderTier.Cached`.
 */
export function renderProjectList(ws: Workspace): RenderedView {
  const nodes: DashboardNode[] = [
    { kind: 'heading', level: 1, text: `${ws.config.team} — projects` },
    { kind: 'action', label: 'New project', route: '/projects/new' },
  ];

  if (ws.projects.length === 0) {
    nodes.push({
      kind: 'text',
      text: 'No projects yet. Create one — its content lives in its own data repo (project ↔ repo).',
    });
  } else {
    nodes.push({
      kind: 'list',
      items: ws.projects.map((p) => ({
        kind: 'card',
        title: p.name,
        body: [
          { kind: 'field', label: 'data repo', value: repoPath(p.dataRepo) },
          { kind: 'field', label: 'renderer', value: effectiveRenderer(ws, p) },
          { kind: 'field', label: 'deploy', value: effectiveDeployTarget(ws, p) },
          { kind: 'link', href: `/projects/${encodeURIComponent(p.name)}`, label: 'open console' },
        ],
      })),
    });
  }

  return { route: '/', title: 'Projects', tier: RenderTier.Cached, nodes };
}

/** The settings view — team + defaults, derived from ever.yml/team.yml → `RenderTier.Cached`. */
export function renderSettings(ws: Workspace): RenderedView {
  const nodes: DashboardNode[] = [
    { kind: 'heading', level: 1, text: 'Workspace settings' },
    { kind: 'field', label: 'team', value: ws.config.team },
    { kind: 'field', label: 'default renderer', value: ws.config.defaults?.renderer ?? DEFAULT_RENDERER },
    { kind: 'field', label: 'default deploy target', value: ws.config.defaults?.deployTarget ?? UNSET_PLACEHOLDER },
    { kind: 'field', label: 'default visibility', value: ws.config.defaults?.visibility ?? 'private' },
    { kind: 'heading', level: 2, text: 'Members' },
    {
      kind: 'list',
      items: ws.team.members.map((m) => ({ kind: 'field', label: m.handle, value: m.role })),
    },
  ];
  return { route: '/settings', title: 'Settings', tier: RenderTier.Cached, nodes };
}

/**
 * The project view — registry facts + a wterm console mount. The console is the live exception; the
 * facts are a cached derivation. `access` (from repo-state) surfaces a data-repo access problem
 * distinctly from a generic load failure.
 */
export function renderProjectView(
  ws: Workspace,
  projectName: string,
  opts: { socketUrl: string; dataRepo?: ProjectDataRepo; connection?: ConnectionSectionOptions },
): RenderedView {
  const entry = ws.projects.find((p) => p.name === projectName);
  if (!entry) {
    return {
      route: `/projects/${projectName}`,
      title: projectName,
      tier: RenderTier.Cached,
      nodes: [
        { kind: 'heading', level: 1, text: projectName },
        { kind: 'badge', tone: 'error', text: 'No such project in this workspace.' },
      ],
    };
  }

  const access = opts.dataRepo?.access ?? 'ok';
  const accessBadge = dataRepoAccessBadge(access);

  const nodes: DashboardNode[] = [
    { kind: 'heading', level: 1, text: entry.name },
    { kind: 'field', label: 'data repo', value: repoPath(entry.dataRepo) },
    accessBadge,
    // The streamed console — a DOM terminal mount, never an iframe (Principle 6, FR-003).
    { kind: 'console-mount', projectName: entry.name, socketUrl: opts.socketUrl },
  ];

  // The editable Git CONNECTION section — GATED by `opts.connection` (ABSENT ⇒ byte-identical to
  // today, the additive regression guard). The platform passes live caps + POST routes (Feature (a)).
  if (opts.connection) {
    const r = entry.dataRepo;
    const facts: ConnectionFacts = {
      host: r.host,
      owner: r.owner,
      repo: r.repo,
      ...(r.ref !== undefined ? { branch: r.ref } : {}),
      status: access === 'ok' ? 'connected' : access,
      access,
    };
    nodes.push(renderConnectionSection(opts.connection.scope ?? 'project', facts, opts.connection));
  }

  return {
    route: `/projects/${projectName}`,
    title: projectName,
    tier: RenderTier.Live,
    nodes,
  };
}

/** Catalog/version stamp the views were rendered against (feeds the cache key downstream). */
export const RENDER_KIT_VERSION = CATALOG.version;

// Single-project mode (no workspace registry) — projects ONE data repo to the same RenderedView IR.
export {
  renderSingleProjectView,
  dataRepoUrl,
  renderConnectionSection,
  CLI_READ_ONLY_CONNECTION_CAPS,
} from './render-single-project.js';
export type {
  SingleProjectViewOptions,
  ConnectionSectionOptions,
} from './render-single-project.js';
