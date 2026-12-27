/**
 * 049-deployments — the Deployments pages are CONTRIBUTED through the 048 `UiSurfacePoint` and
 * resolve their data via the 048 `ctx.resolve` seam (T012/T012b; FR-014/FR-017/FR-024, NFR-004).
 *
 *   - the plugin's `register(reg)` adds a `UiSurfaceContribution` on `UiSurfacePoint` carrying the
 *     `deployments` + `deployment-detail` pages WITH `nav: { group: 'Project', label:
 *     'Deployments' }` metadata (so `0 ui` routes them AND lists them — 048 FR-024);
 *   - the contribution folds into the `DashboardPageRegistry` AFTER the built-ins; the routes
 *     `/deployments` + `/deployments/<id>` (id percent-DECODED) match; built-ins are not shadowed;
 *   - `serve.ts`'s router is NOT edited for this feature (no 'deployments' literal in serve.ts);
 *   - T012b: `project(ctx)` resolves `DeploymentsProviderRef` via `ctx.resolve` — a bound local
 *     read port over a REAL `ever.output/deployments.json` yields a POPULATED table; an unbound
 *     resolve (`undefined`) yields the honest `table.emptyText` empty state, never a hard error;
 *   - the `0 ui` host defaults: `withDefaultProviderBindings` binds the creds-free local port
 *     under `'ever.deployments'` (a host-supplied binding for the same ref wins) and
 *     `withDefaultSurfaceContributions` appends the contribution exactly once (deduped by id).
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { promises as fs, readFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { UiSurfacePoint } from '@ever-zero/plugin';
import { uiPlugin } from '../src/plugin.js';
import {
  deploymentDetailPage,
  deploymentsPage,
  deploymentsSurfaceContribution,
} from '../src/surface/deployments-page.js';
import { createLocalDeploymentsReadPort } from '../src/surface/local-deployments.js';
import {
  withDefaultProviderBindings,
  withDefaultSurfaceContributions,
} from '../src/command/ui-command.js';
import { builtInRegistry } from '../src/render/built-in-pages.js';
import {
  createPageDataResolver,
  foldContributions,
  projectPageView,
} from '../src/render/page-registry.js';
import type { PageContext, UiSurfaceContribution } from '../src/render/page-registry.js';
import type { TableNode } from '../src/render/kit/catalog.js';
import {
  DEPLOYMENTS_EMPTY_TEXT,
  DEPLOYMENTS_NOT_CONFIGURED_TEXT,
} from '../src/render/render-deployments.js';
import type { Workspace } from '../src/workspace/model.js';

/* ── helpers ─────────────────────────────────────────────────────────────────────────────────── */

const here = path.dirname(fileURLToPath(import.meta.url));

/** A minimal workspace for the built-in registry (the built-ins only need it lazily). */
const workspace: Workspace = {
  config: { team: 'acme', members: [] },
  projects: [],
} as unknown as Workspace;

function makeRegistry() {
  const registry = builtInRegistry({
    getWorkspace: () => workspace,
    socketUrlFor: (name) => `ws://127.0.0.1:7017/console/${name}`,
  });
  return registry;
}

function pageCtx(over: Partial<PageContext> = {}): PageContext {
  return {
    route: '/deployments',
    data: workspace,
    socketUrl: (name: string) => `ws://127.0.0.1:7017/${name}`,
    resolve: () => undefined,
    ...over,
  };
}

let dir: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ever-ui-deployments-'));
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

/** Write a REAL local index (the shape the CLI's deploy chokepoint writes). */
async function writeIndex(rows: unknown[]): Promise<void> {
  const p = path.join(dir, 'ever.output', 'deployments.json');
  await fs.mkdir(path.dirname(p), { recursive: true });
  await fs.writeFile(p, JSON.stringify({ version: 1, deployments: rows }, null, 2), 'utf8');
}

function indexRow(id: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    env: 'production',
    target: 'node',
    render: { id: `rndr_${id}`, env: 'production', commit: `commit_${id}`, output: 'ever.output/' },
    status: 'ready',
    url: `https://fake.zero.ever.co/${id}`,
    provisioning: { status: 'provisioned', url: `https://fake.zero.ever.co/${id}` },
    createdAt: '2026-07-01T00:00:00.000Z',
    readyAt: '2026-07-01T00:00:05.000Z',
    source: 'cli',
    ...over,
  };
}

/* ── T012: contributed, not hardcoded ────────────────────────────────────────────────────────── */

describe('the pages are CONTRIBUTED through UiSurfacePoint from register(reg) (FR-014/I7)', () => {
  it("register(reg) adds a UiSurfaceContribution carrying both pages with the 'Project' nav metadata", () => {
    const added = new Map<string, unknown[]>();
    const reg = {
      get: (point: { id: string }) => ({
        add: (item: unknown) => {
          const items = added.get(point.id) ?? [];
          items.push(item);
          added.set(point.id, items);
        },
      }),
    };
    uiPlugin.register!(reg as never);
    const contributions = (added.get(UiSurfacePoint.id) ?? []) as UiSurfaceContribution[];
    // register(reg) now contributes the 049 deployments AND the 052 domains surfaces (both via
    // UiSurfacePoint — additive); this test asserts the DEPLOYMENTS one specifically.
    const deploymentsContribution = contributions.find((c) =>
      c.pages.some((p) => p.id === 'deployments'),
    );
    expect(deploymentsContribution).toBeDefined();
    const pages = deploymentsContribution!.pages;
    expect(pages.map((p) => p.id)).toEqual(['deployments', 'deployment-detail']);
    expect(pages[0]!.nav).toEqual({ group: 'Project', label: 'Deployments', order: 1 });
    expect(pages[0]!.tier).toBe('cached'); // list = cached (NFR-003) …
    expect(pages[1]!.tier).toBe('live'); // … detail = live (the log mount).
  });

  it('folds AFTER the built-ins: /deployments + /deployments/<id> route; built-ins are not shadowed', () => {
    const registry = makeRegistry();
    const result = foldContributions(registry, [deploymentsSurfaceContribution()]);
    expect(result.added).toBe(2);
    expect(result.rejected).toEqual([]);
    // The stable routes match (NFR-004); the detail id is percent-DECODED (048).
    expect(registry.match('/deployments')?.page.id).toBe('deployments');
    const detail = registry.match('/deployments/dpl%20one');
    expect(detail?.page.id).toBe('deployment-detail');
    expect(detail?.param).toBe('dpl one');
    // Built-ins still win their exact routes (folded AFTER, never shadowing — 048 FR-006).
    expect(registry.match('/')?.page.id).toBe('projects');
    expect(registry.match('/settings')?.page.id).toBe('settings');
    // The nav derives from the page metadata: the pages() list carries the deployments page.
    expect(registry.pages().some((p) => p.id === 'deployments')).toBe(true);
  });

  it("serve.ts's view(route) router is NOT edited for this feature (I7 — contribution, not hardcode)", () => {
    const serveSource = readFileSync(path.join(here, '../src/server/serve.ts'), 'utf8');
    expect(serveSource).not.toMatch(/deployments/i);
  });
});

/* ── T012b: the ctx.resolve seam (FR-024 via 048 FR-032) ─────────────────────────────────────── */

describe('project(ctx) resolves DeploymentsProviderRef via ctx.resolve — NOT ctx.data (FR-024)', () => {
  it('a bound creds-free local port over a REAL index yields a POPULATED table', async () => {
    await writeIndex([indexRow('dpl_old'), indexRow('dpl_new')]);
    const page = deploymentsPage();
    const view = page.project(
      pageCtx({ resolve: (() => createLocalDeploymentsReadPort(dir)) as PageContext['resolve'] }),
    ) as { nodes: TableNode[] };
    const table = view.nodes.find((n) => n.kind === 'table')!;
    // Newest-first from the store; the workspace ctx.data carried NONE of this history.
    expect(table.rows.map((r) => r.id)).toEqual(['dpl_new', 'dpl_old']);
  });

  it('an UNBOUND resolve (undefined) renders the DISTINCT not-configured text — never a hard error', () => {
    const page = deploymentsPage();
    const view = page.project(pageCtx({ resolve: () => undefined })) as { nodes: TableNode[] };
    const table = view.nodes.find((n) => n.kind === 'table')!;
    expect(table.rows).toEqual([]);
    // FR-016: NO provider resolved ⇒ the not-configured text, DISTINCT from a bound-but-empty store.
    expect(table.emptyText).toBe(DEPLOYMENTS_NOT_CONFIGURED_TEXT);
  });

  it('a BOUND-but-EMPTY provider renders DEPLOYMENTS_EMPTY_TEXT — distinct from not-configured (FR-016)', async () => {
    // A real, resolvable port over an EMPTY store (no rows) — the "configured, nothing yet" state.
    await writeIndex([]);
    const page = deploymentsPage();
    const view = page.project(
      pageCtx({ resolve: (() => createLocalDeploymentsReadPort(dir)) as PageContext['resolve'] }),
    ) as { nodes: TableNode[] };
    const table = view.nodes.find((n) => n.kind === 'table')!;
    expect(table.rows).toEqual([]);
    expect(table.emptyText).toBe(DEPLOYMENTS_EMPTY_TEXT);
    // The two states MUST read differently (the audit gap: both used to be DEPLOYMENTS_EMPTY_TEXT).
    expect(DEPLOYMENTS_EMPTY_TEXT).not.toBe(DEPLOYMENTS_NOT_CONFIGURED_TEXT);
  });

  it('detail: a LOCAL port (get only) renders record fields + an UNSEEDED live mount, no Inspect (honest)', async () => {
    await writeIndex([indexRow('dpl_1')]);
    const page = deploymentDetailPage();
    const view = page.project(
      pageCtx({
        param: 'dpl_1',
        resolve: (() => createLocalDeploymentsReadPort(dir)) as PageContext['resolve'],
      }),
    ) as { nodes: Array<{ kind: string; title?: string; seed?: unknown }> };
    // The record renders; NO Inspect section (the local port has no inspect seam) — degrade honestly.
    expect(view.nodes.some((n) => n.kind === 'detail-list')).toBe(true);
    expect(view.nodes.some((n) => n.kind === 'section' && n.title === 'Inspect')).toBe(false);
    const stream = view.nodes.find((n) => n.kind === 'log-stream');
    expect(stream).toBeDefined();
    expect(stream!.seed).toBeUndefined(); // no logSeed on the local port ⇒ unseeded live mount
  });

  it('detail: a richer port exposing inspect(id)/logSeed(id) populates the Inspect section + seeds the mount (FR-015 drain seam)', async () => {
    await writeIndex([indexRow('dpl_1')]);
    // A host-bound port that ADDITIONALLY exposes the DeployTargetOps-backed inspect + one-shot drain.
    const localPort = createLocalDeploymentsReadPort(dir);
    const richPort = {
      get: (id: string) => localPort.get(id),
      list: (f?: unknown) => localPort.list(f as never),
      current: (env: never) => localPort.current(env),
      inspect: (id: string) => ({
        routes: ['/', '/about'],
        tierMix: { cached: 3, live: 1 },
        resolvedProviders: { 'ever.agent': `agent-for-${id}` },
      }),
      logSeed: (id: string) => [`trace ${id} #1`, `trace ${id} #2`],
    };
    const page = deploymentDetailPage();
    const view = page.project(
      pageCtx({ param: 'dpl_1', resolve: (() => richPort) as PageContext['resolve'] }),
    ) as { nodes: Array<{ kind: string; title?: string; seed?: readonly string[]; body?: unknown }> };
    // The Inspect section now renders (routes / tier mix / resolved providers).
    expect(view.nodes.some((n) => n.kind === 'section' && n.title === 'Inspect')).toBe(true);
    // The live mount is SEEDED with the drained provenance traces (no iframe — a log-stream node).
    const stream = view.nodes.find((n) => n.kind === 'log-stream');
    expect(stream!.seed).toEqual(['trace dpl_1 #1', 'trace dpl_1 #2']);
  });

  it('end-to-end through the 048 registry runner: PageDataResolver bindings → populated view', async () => {
    await writeIndex([indexRow('dpl_1')]);
    const registry = makeRegistry();
    foldContributions(registry, [deploymentsSurfaceContribution()]);
    const match = registry.match('/deployments')!;
    const resolver = createPageDataResolver({
      'ever.deployments': createLocalDeploymentsReadPort(dir),
    });
    const view = projectPageView(
      match,
      {
        route: '/deployments',
        data: workspace,
        socketUrl: (name) => `ws://127.0.0.1:7017/${name}`,
      },
      resolver,
    );
    const table = view.nodes.find((n) => n.kind === 'table') as TableNode;
    expect(table.rows.map((r) => r.id)).toEqual(['dpl_1']);
    // The detail page renders through the same seam (param decoded by the registry).
    const detailMatch = registry.match('/deployments/dpl_1')!;
    const detailView = projectPageView(
      detailMatch,
      {
        route: '/deployments/dpl_1',
        param: 'dpl_1',
        data: workspace,
        socketUrl: (name) => `ws://127.0.0.1:7017/${name}`,
      },
      resolver,
    );
    expect(detailView.tier).toBe('live');
    expect(detailView.nodes.some((n) => n.kind === 'log-stream')).toBe(true);
  });

  it('an unknown detail id degrades to the honest not-found affordance (NFR-006), never a crash', async () => {
    await writeIndex([indexRow('dpl_1')]);
    const registry = makeRegistry();
    foldContributions(registry, [deploymentsSurfaceContribution()]);
    const match = registry.match('/deployments/dpl_gone')!;
    const view = projectPageView(
      match,
      {
        route: '/deployments/dpl_gone',
        param: 'dpl_gone',
        data: workspace,
        socketUrl: (name) => `ws://127.0.0.1:7017/${name}`,
      },
      createPageDataResolver({ 'ever.deployments': createLocalDeploymentsReadPort(dir) }),
    );
    const alert = view.nodes.find((n) => n.kind === 'alert') as { title: string } | undefined;
    expect(alert).toBeDefined();
    expect(alert!.title).toMatch(/not recorded/i);
  });
});

/* ── the `0 ui` host defaults (FR-024 wiring) ────────────────────────────────────────────────── */

describe('the 0 ui host defaults: creds-free binding + deduped contribution', () => {
  it('withDefaultProviderBindings binds the local port under ever.deployments; a supplied map binding WINS', async () => {
    await writeIndex([indexRow('dpl_1')]);
    const defaults = withDefaultProviderBindings(dir) as Record<string, unknown>;
    expect(defaults['ever.deployments']).toBeDefined();
    // The default binding reads the REAL local index.
    const port = defaults['ever.deployments'] as { list(): readonly { id: string }[] };
    expect(port.list().map((d) => d.id)).toEqual(['dpl_1']);
    // A host-supplied binding for the same ref replaces the default (Principle 8).
    const hosted = { list: () => [] };
    const merged = withDefaultProviderBindings(dir, { 'ever.deployments': hosted }) as Record<
      string,
      unknown
    >;
    expect(merged['ever.deployments']).toBe(hosted);
  });

  it('a supplied bindings FUNCTION is consulted first and falls through to the defaults', async () => {
    await writeIndex([indexRow('dpl_1')]);
    const fn = (refId: string) => (refId === 'acme.other' ? { other: true } : undefined);
    const merged = withDefaultProviderBindings(dir, fn) as (
      refId: string,
      plugin: string,
    ) => unknown;
    expect(merged('acme.other', 'x')).toEqual({ other: true });
    const port = merged('ever.deployments', 'x') as { list(): readonly unknown[] };
    expect(port.list()).toHaveLength(1);
  });

  it('withDefaultSurfaceContributions appends the deployments contribution exactly once (deduped by id)', () => {
    const first = withDefaultSurfaceContributions();
    expect(first.some((c) => c.pages.some((p) => p.id === 'deployments'))).toBe(true);
    // Already delivered (e.g. via the kernel UiSurfacePoint thread) ⇒ nothing appended.
    const again = withDefaultSurfaceContributions(first);
    const count = again.flatMap((c) => c.pages).filter((p) => p.id === 'deployments').length;
    expect(count).toBe(1);
  });
});
