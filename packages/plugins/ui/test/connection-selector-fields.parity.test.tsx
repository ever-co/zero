/** @jsxImportSource react */
/**
 * rc.5 — the selector connection fields lower to DISABLED `<option>`s in ALL THREE render targets
 * (inert project-html, React SSR, Solid SSR), and the host-fill hint surfaces as `data-async-source`.
 *
 * The platform supplies the live owner/repo/branch options; the package stays HEADLESS — it emits the
 * host select with its static GitHub option + the disabled SOON providers (GitLab/Bitbucket) and an
 * `asyncSource` marker on owner/repo/branch so the host knows which async source fills each. A disabled
 * `<option>` is VISIBLE roadmap the user cannot pick. This file proves the disabled options + the marker
 * render identically across the inert/React/Solid targets, and that a host-supplied STATIC select +
 * the text confirm field are unchanged (regression).
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { renderToString as solidRenderToString } from 'solid-js/web';
import { describe, expect, it } from 'vitest';
import { DashboardView as ReactDashboardView } from '../src/render-react/index.js';
import { DashboardView as SolidDashboardView } from '../src/render-solid/index.jsx';
import { projectDashboardHtml } from '../src/render/project-html.js';
import { buildConnectionPanel } from '../src/render/actions/contract.js';
import type { ConnectionFacts } from '../src/render/actions/contract.js';
import { RenderTier } from '../src/render/render-dashboard.js';
import type { RenderedView } from '../src/render/render-dashboard.js';
import type { DashboardNode } from '../src/render/kit/catalog.js';

const FACTS: ConnectionFacts = {
  host: 'github',
  owner: 'acme',
  repo: 'jobs',
  branch: 'main',
  status: 'connected',
  access: 'ok',
};

const panel = (): DashboardNode =>
  buildConnectionPanel({
    scope: 'project',
    connection: FACTS,
    caps: { canConnect: true, canChange: true, canDisconnect: true },
    routes: { connect: '/c', change: '/ch', disconnect: '/d' },
  });

const view = (node: DashboardNode): RenderedView => ({
  route: '/',
  title: 'connection',
  tier: RenderTier.Cached,
  nodes: [node],
});

// The three target serializers, each producing a string of markup for one IR view.
const inert = (node: DashboardNode): string => projectDashboardHtml(view(node));
const react = (node: DashboardNode): string => renderToStaticMarkup(<ReactDashboardView view={view(node)} />);
const solid = (node: DashboardNode): string => solidRenderToString(() => SolidDashboardView({ view: view(node) }));

const TARGETS: Array<{ name: string; render: (n: DashboardNode) => string }> = [
  { name: 'inert project-html', render: inert },
  { name: 'React SSR', render: react },
  { name: 'Solid SSR', render: solid },
];

describe('selector connection fields render in all three targets', () => {
  for (const t of TARGETS) {
    describe(t.name, () => {
      it('renders the GitLab + Bitbucket SOON providers as DISABLED <option>s', () => {
        const out = t.render(panel());
        // Both SOON providers appear, each on a `disabled` option.
        expect(out).toMatch(/<option[^>]*\bdisabled[^>]*value="gitlab"|<option[^>]*value="gitlab"[^>]*\bdisabled/);
        expect(out).toMatch(/<option[^>]*\bdisabled[^>]*value="bitbucket"|<option[^>]*value="bitbucket"[^>]*\bdisabled/);
        expect(out).toContain('GitLab — SOON');
        expect(out).toContain('Bitbucket — SOON');
      });

      it('the enabled GitHub option is NOT disabled (the one pickable host)', () => {
        const out = t.render(panel());
        // Isolate the GitHub option tag and assert it carries no `disabled`.
        const m = out.match(/<option[^>]*value="github"[^>]*>/);
        expect(m).toBeTruthy();
        expect(m![0]).not.toContain('disabled');
      });

      it('marks owner/repo/branch selects with their host-fill data-async-source hint', () => {
        const out = t.render(panel());
        expect(out).toContain('data-async-source="git-owners"');
        expect(out).toContain('data-async-source="git-repos"');
        expect(out).toContain('data-async-source="git-branches"');
        // The host select is statically emitted — no async hint on it.
        const hostSelect = out.match(/<select[^>]*name="host"[^>]*>/);
        expect(hostSelect).toBeTruthy();
        expect(hostSelect![0]).not.toContain('data-async-source');
      });

      it('emits exactly FOUR disabled options: the 2 SOON providers × the 2 forms with a host field', () => {
        // The connect + change affordances each carry the host select (2 disabled SOON options each);
        // disconnect collects no fields. So 2 providers × 2 host selects = 4 disabled options total.
        const out = t.render(panel());
        const disabled = out.match(/<option[^>]*\bdisabled\b[^>]*>/g) ?? [];
        expect(disabled.length).toBe(4);
        // …and every disabled option is one of the two SOON providers (never an enabled choice).
        for (const opt of disabled) {
          expect(opt).toMatch(/value="(gitlab|bitbucket)"/);
        }
      });
    });
  }
});

describe('regression — a host-supplied STATIC select + text field are unchanged', () => {
  // A select WITHOUT disabledOptions/asyncSource (the pre-rc.5 static-select shape) + a text field:
  // both must still render exactly as before (no disabled option, no async hint, no breakage).
  const staticPanel = (): DashboardNode => ({
    kind: 'connection-panel',
    scope: 'project',
    connection: FACTS,
    affordances: [
      {
        intent: 'connection.connect',
        available: true,
        action: {
          intent: 'connection.connect',
          method: 'POST',
          endpoint: '/c',
          fields: [
            {
              name: 'role',
              label: 'Role',
              kind: 'select',
              value: 'admin',
              required: true,
              options: [
                { value: 'admin', label: 'Admin' },
                { value: 'member', label: 'Member' },
              ],
            },
            { name: 'note', label: 'Note', kind: 'text', value: 'hi', placeholder: 'note…' },
          ],
        },
      },
    ],
  });

  for (const t of TARGETS) {
    it(`${t.name}: a static select renders its options with NO disabled option + NO async hint`, () => {
      const out = t.render(staticPanel());
      expect(out).toContain('value="admin"');
      expect(out).toContain('value="member"');
      // No disabled option anywhere — this select has no disabledOptions.
      expect(out).not.toMatch(/<option[^>]*\bdisabled\b/);
      // No async hint — this select has no asyncSource.
      expect(out).not.toContain('data-async-source');
    });

    it(`${t.name}: the text field still renders as a text input (unchanged)`, () => {
      const out = t.render(staticPanel());
      expect(out).toMatch(/<input[^>]*type="text"[^>]*name="note"|<input[^>]*name="note"[^>]*type="text"/);
      // The prefilled value survives.
      expect(out).toContain('hi');
      // …and it is NOT a select.
      expect(out).not.toMatch(/<select[^>]*name="note"/);
    });
  }
});
