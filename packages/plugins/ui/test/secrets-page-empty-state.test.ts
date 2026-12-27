/**
 * 051 "Ever Zero Secrets" creds-free render matrix (T017b; FR-020/FR-021; 048 FR-032):
 *  (a) a `list`-capable creds-free winner (the sync-snapshot shape of the `ever` sealed store)
 *      bound via 048's `PageDataResolver` → REAL masked `SecretMeta[]`, a NON-BLANK render;
 *  (b) a `get`/`has`-only winner (the FR-001 env-default shape) OR `ctx.resolve` → undefined
 *      (unbound/ungranted) → the HONEST EMPTY STATE `table.emptyText`
 *      ("no secrets backend configured — select a provider") + the value-free descriptor form —
 *      NON-BLANK, and NOT a hard "not provisioned" error;
 *  and in EVERY arm: no secret value in the IR (masked rows carry only the placeholder).
 */

import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

import { secretsPage, secretsSurfaceContribution, hasSecretsSnapshot } from '../src/render/secrets-page.js';
import { SECRETS_EMPTY_TEXT, SECRETS_ROUTE } from '../src/render/render-secrets.js';
import { serve } from '../src/server/serve.js';
import type { ServerBinding } from '../src/server/serve.js';
import { walkNodes, MASKED_VALUE_PLACEHOLDER } from '../src/render/kit/catalog.js';
import type { DashboardNode, KeyValueNode, TableNode } from '../src/render/kit/catalog.js';
import type { PageContext } from '../src/render/page-registry.js';
import type { RenderedView } from '../src/render/render-dashboard.js';
import type { ResolvedWorkspace } from '../src/workspace/resolve-workspace.js';

const FIXTURE_WORKSPACE = join(fileURLToPath(new URL('../fixtures', import.meta.url)), 'ever-workspace');
const fixtureWorkspace = (): ResolvedWorkspace => ({
  root: FIXTURE_WORKSPACE,
  configPath: `${FIXTURE_WORKSPACE}/ever.yml`,
  projectsDir: `${FIXTURE_WORKSPACE}/projects`,
  stateDir: `${FIXTURE_WORKSPACE}/.ever`,
});
const fakeBinding: ServerBinding = {
  listen: async () => {},
  close: async () => {},
  socketBase: (port) => `ws://127.0.0.1:${port}`,
};

/** The creds-free `ever` sealed-store SHAPE: full CRUD + the sync `listSnapshot()` seam. */
function everStoreShapedWinner(names: readonly string[]) {
  const values = new Map(names.map((n) => [n, `sealed-value-of-${n}`]));
  return {
    selectionId: 'ever',
    get: async (name: string) => values.get(name),
    has: async (name: string) => values.has(name),
    list: async () => [...values.keys()].map((name) => ({ name })),
    listSnapshot: () => [...values.keys()].map((name) => ({ name })),
    set: async (name: string, value: string) => void values.set(name, value),
    delete: async (name: string) => void values.delete(name),
  };
}

/** The FR-001 env-default winner SHAPE: get/has only — no list. */
const envShapedWinner = {
  get: (name: string) => (name === 'IN_ENV' ? 'env-value' : undefined),
  has: (name: string) => name === 'IN_ENV',
};

const findKind = <T extends DashboardNode>(view: RenderedView, kind: string): T[] => {
  const found: T[] = [];
  walkNodes(view.nodes, (n) => {
    if (n.kind === kind) found.push(n as T);
  });
  return found;
};

async function servedWith(providerBindings?: Record<string, unknown>) {
  return serve({
    workspace: fixtureWorkspace(),
    binding: fakeBinding,
    spawner: { spawn: vi.fn() },
    surfaceContributions: [secretsSurfaceContribution],
    ...(providerBindings ? { providerBindings } : {}),
  });
}

describe('(a) the creds-free list-capable winner → REAL masked data (FR-021)', () => {
  it('renders a NON-BLANK view with the real names, masked values, and NO empty state', async () => {
    const winner = everStoreShapedWinner(['DATABASE_URL', 'AI_GATEWAY_API_KEY']);
    const dash = await servedWith({ 'ever.secrets': winner });
    const view = dash.view(SECRETS_ROUTE);

    const [table] = findKind<TableNode>(view, 'table');
    expect(table!.rows.map((r) => r['name'])).toEqual(['DATABASE_URL', 'AI_GATEWAY_API_KEY']);
    const [kv] = findKind<KeyValueNode>(view, 'key-value');
    expect(kv!.rows).toHaveLength(2);
    for (const row of kv!.rows) {
      expect(row.masked).toBe(true);
      expect(row.value).toBe(MASKED_VALUE_PLACEHOLDER);
    }
    // NEVER a value in the IR — the sealed values the winner CAN return are absent everywhere.
    expect(JSON.stringify(view)).not.toContain('sealed-value-of-');
    expect(view.nodes.length).toBeGreaterThan(0); // non-blank
    await dash.stop();
  });

  it('hasSecretsSnapshot recognizes the sync seam; the page renders SYNCHRONOUSLY through it', () => {
    const winner = everStoreShapedWinner(['A']);
    expect(hasSecretsSnapshot(winner)).toBe(true);
    expect(hasSecretsSnapshot(envShapedWinner)).toBe(false);
    const ctx: PageContext = {
      route: SECRETS_ROUTE,
      data: {},
      socketUrl: () => 'ws://127.0.0.1:0/x',
      resolve: <T>() => winner as unknown as T,
    };
    const view = secretsPage.project(ctx);
    // Sync — not a Promise (the standalone loopback server's request path is synchronous).
    expect(view).not.toBeInstanceOf(Promise);
    const [table] = findKind<TableNode>(view as RenderedView, 'table');
    expect(table!.rows).toEqual([expect.objectContaining({ name: 'A' })]);
  });
});

describe('(b) no list-capable winner → the HONEST EMPTY STATE (FR-020, 048 FR-032)', () => {
  async function expectHonestEmptyState(providerBindings?: Record<string, unknown>) {
    const dash = await servedWith(providerBindings);
    const view = dash.view(SECRETS_ROUTE);
    const [table] = findKind<TableNode>(view, 'table');
    expect(table!.rows).toEqual([]);
    expect(table!.emptyText).toBe(SECRETS_EMPTY_TEXT);
    // NON-BLANK: the switcher + the value-free descriptor form still render.
    expect(findKind(view, 'section').length).toBeGreaterThanOrEqual(2);
    // NOT a hard "not provisioned" error (the cross-cutting degrade-to-empty rule).
    walkNodes(view.nodes, (n) => {
      if (n.kind === 'alert') expect(n.title.toLowerCase()).not.toContain('not provisioned');
    });
    expect(JSON.stringify(view)).not.toContain('env-value');
    await dash.stop();
  }

  it('a get/has-only winner (the FR-001 env default) reaches the empty state', async () => {
    await expectHonestEmptyState({ 'ever.secrets': envShapedWinner });
  });

  it('an UNBOUND ref (ctx.resolve → undefined) reaches the same empty state', async () => {
    await expectHonestEmptyState(); // no providerBindings at all
  });
});
