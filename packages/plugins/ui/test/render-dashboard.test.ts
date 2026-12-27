import { describe, expect, it } from 'vitest';

import {
  renderProjectList,
  renderSettings,
  renderProjectView,
  RenderTier,
  RENDER_KIT_VERSION,
} from '../src/render/render-dashboard.js';
import { assertNoIframe, CATALOG, NODE_KINDS } from '../src/render/kit/catalog.js';
import type { DashboardNode } from '../src/render/kit/catalog.js';
import type { ProjectDataRepo, Workspace } from '../src/workspace/model.js';

// A small, hand-built workspace model (no IO) — the render layer is a pure projection of this.
const ws = (over: Partial<Workspace> = {}): Workspace => ({
  config: { team: 'acme', defaults: { renderer: 'solid', deployTarget: 'vercel', visibility: 'private' } },
  team: { members: [{ handle: 'jane', role: 'owner' }, { handle: 'c1', role: 'member' }] },
  projects: [
    {
      name: 'acme-careers',
      dataRepo: { host: 'github', owner: 'acme', repo: 'acme-careers' },
      setup: { seededFrom: 'import' },
      render: { renderer: 'solid' },
      deploy: { target: 'vercel' },
    },
  ],
  state: { files: {} },
  ...over,
});

/** Collect every node kind in a view (walking lists/cards) for structural assertions. */
function kindsOf(nodes: readonly DashboardNode[], acc: string[] = []): string[] {
  for (const n of nodes) {
    acc.push(n.kind);
    if (n.kind === 'list') kindsOf(n.items, acc);
    if (n.kind === 'card') kindsOf(n.body, acc);
  }
  return acc;
}

describe('render kit catalog (the typed IR vocabulary)', () => {
  it('exposes a stable, closed node-kind set and a versioned catalog', () => {
    expect(CATALOG.kit).toBe('@ever-zero/plugin-ui');
    expect(CATALOG.nodes).toEqual(NODE_KINDS);
    expect(RENDER_KIT_VERSION).toBe(CATALOG.version);
    // No iframe kind exists in the vocabulary at all (Principle 6).
    expect(NODE_KINDS as readonly string[]).not.toContain('iframe');
  });

  it('assertNoIframe walks nested children and rejects a smuggled iframe node (Principle 6)', () => {
    const clean: DashboardNode[] = [
      { kind: 'heading', level: 1, text: 'ok' },
      { kind: 'list', items: [{ kind: 'card', title: 'c', body: [{ kind: 'text', text: 't' }] }] },
    ];
    expect(() => assertNoIframe(clean)).not.toThrow();

    // Force a structurally-invalid node nested deep inside a card to prove the walk reaches it.
    const smuggled = [
      { kind: 'card', title: 'c', body: [{ kind: 'iframe', src: 'evil' }] },
    ] as unknown as DashboardNode[];
    expect(() => assertNoIframe(smuggled)).toThrow(/iframe/i);
  });
});

describe('renderProjectList (FR-006 — derive the project list from YAML, cache tier)', () => {
  it('emits a heading, a New-project action, and one card per registry entry', () => {
    const view = renderProjectList(ws());
    expect(view.tier).toBe(RenderTier.Cached);
    expect(view.route).toBe('/');

    const kinds = kindsOf(view.nodes);
    expect(kinds).toContain('action');
    expect(kinds).toContain('card');
    // Heading carries the team handle.
    const heading = view.nodes.find((n) => n.kind === 'heading');
    expect(heading && heading.kind === 'heading' && heading.text).toContain('acme');
    // Never an iframe in a rendered view (acceptance scenario 7 / Principle 6).
    expect(() => assertNoIframe(view.nodes)).not.toThrow();
  });

  it('falls back to workspace defaults for a project missing renderer/deploy', () => {
    const view = renderProjectList(
      ws({
        projects: [
          { name: 'bare', dataRepo: { host: 'github', owner: 'a', repo: 'b' }, setup: {} },
        ],
      }),
    );
    const fields = kindsOf(view.nodes); // ensure it rendered a card with fields, not crashed
    expect(fields).toContain('field');
    const json = JSON.stringify(view.nodes);
    // renderer falls back to the workspace default ("solid"); deploy to default target ("vercel").
    expect(json).toContain('solid');
    expect(json).toContain('vercel');
  });

  it('renders a usable first-run empty state with a create path (Edge Case: empty workspace)', () => {
    const view = renderProjectList(ws({ projects: [] }));
    const kinds = kindsOf(view.nodes);
    expect(kinds).toContain('action'); // "New project" still offered
    expect(kinds).not.toContain('card'); // no project cards
    const text = view.nodes.find((n) => n.kind === 'text');
    expect(text && text.kind === 'text' && text.text).toMatch(/no projects yet/i);
  });
});

describe('renderSettings (FR-006 — team + defaults from ever.yml/team.yml)', () => {
  it('lists each member with their role and the workspace defaults', () => {
    const view = renderSettings(ws());
    expect(view.route).toBe('/settings');
    expect(view.tier).toBe(RenderTier.Cached);
    const json = JSON.stringify(view.nodes);
    expect(json).toContain('jane');
    expect(json).toContain('owner');
    expect(json).toContain('member');
  });
});

describe('renderProjectView (FR-008 — live console mount + distinct access state)', () => {
  it('mounts a DOM console (never an iframe) and tags the view Live', () => {
    const view = renderProjectView(ws(), 'acme-careers', { socketUrl: 'ws://127.0.0.1:7017/console/acme-careers' });
    expect(view.tier).toBe(RenderTier.Live); // the streamed console is the earned live exception
    const mount = view.nodes.find((n) => n.kind === 'console-mount');
    expect(mount).toBeDefined();
    expect(mount && mount.kind === 'console-mount' && mount.socketUrl).toContain('ws://');
    expect(() => assertNoIframe(view.nodes)).not.toThrow();
  });

  it('surfaces an "unauthorized" data-repo access problem distinctly from a load failure (Edge Case)', () => {
    const dataRepo: ProjectDataRepo = {
      pointer: { host: 'github', owner: 'acme', repo: 'acme-careers' },
      access: 'unauthorized',
    };
    const view = renderProjectView(ws(), 'acme-careers', { socketUrl: 'ws://x', dataRepo });
    const badge = view.nodes.find((n) => n.kind === 'badge');
    expect(badge && badge.kind === 'badge' && badge.tone).toBe('warn');
    expect(badge && badge.kind === 'badge' && badge.text).toMatch(/access denied|token/i);
  });

  it('surfaces a "missing" data repo as an error badge', () => {
    const dataRepo: ProjectDataRepo = { pointer: { host: 'github', owner: 'a', repo: 'b' }, access: 'missing' };
    const view = renderProjectView(ws(), 'acme-careers', { socketUrl: 'ws://x', dataRepo });
    const badge = view.nodes.find((n) => n.kind === 'badge');
    expect(badge && badge.kind === 'badge' && badge.tone).toBe('error');
  });

  it('renders an error view (no console mount) for a project absent from the registry', () => {
    const view = renderProjectView(ws(), 'does-not-exist', { socketUrl: 'ws://x' });
    expect(view.nodes.some((n) => n.kind === 'console-mount')).toBe(false);
    const badge = view.nodes.find((n) => n.kind === 'badge');
    expect(badge && badge.kind === 'badge' && badge.tone).toBe('error');
    expect(badge && badge.kind === 'badge' && badge.text).toMatch(/no such project/i);
  });

  // ── The editable Git connection section (Feature (a)) — ADDITIVE + gated ─────────────────────
  it('WITHOUT connection caps the project view is byte-identical to today (no panel)', () => {
    const without = renderProjectView(ws(), 'acme-careers', { socketUrl: 'ws://x' });
    expect(without.nodes.some((n) => n.kind === 'connection-panel')).toBe(false);
    const baseline = renderProjectView(ws(), 'acme-careers', { socketUrl: 'ws://x' });
    expect(without).toEqual(baseline);
  });

  it('WITH connection caps the project view inserts a Connection section + panel (scope=project)', () => {
    const view = renderProjectView(ws(), 'acme-careers', {
      socketUrl: 'ws://x',
      connection: { caps: { canConnect: true, canChange: true, canDisconnect: true } },
    });
    const panel = view.nodes.find((n) => n.kind === 'connection-panel' || (n.kind === 'section'));
    expect(panel).toBeDefined();
    const flat = JSON.stringify(view.nodes);
    expect(flat).toContain('connection-panel');
    expect(flat).toContain('acme-careers'); // owner/repo facts derived from the entry
  });
});
