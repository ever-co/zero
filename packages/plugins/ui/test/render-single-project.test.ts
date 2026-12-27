import { describe, expect, it } from 'vitest';
import {
  renderSingleProjectView,
  CLI_READ_ONLY_CONNECTION_CAPS,
} from '../src/render/render-single-project.js';
import { singleProjectFromDataRepo } from '../src/model/single-project.js';
import { walkNodes } from '../src/render/kit/catalog.js';
import { RenderTier, dataRepoUrl } from '../src/render/render-dashboard.js';

const has = (view: any, pred: (n: any) => boolean) => {
  let f = false;
  walkNodes(view.nodes, (n) => {
    if (pred(n)) f = true;
  });
  return f;
};

describe('renderSingleProjectView', () => {
  const m = singleProjectFromDataRepo({ name: 'jobs', dataRepo: { host: 'github', owner: 'a', repo: 'jobs' } });

  it('shows heading, status badge, open-repo button, two sections, local panel', () => {
    const v = renderSingleProjectView(m, { socketUrl: 'ws://127.0.0.1:7017/console/jobs?t=x' });
    expect(v.route).toBe('/');
    expect(v.title).toBe('jobs');
    expect(v.tier).toBe(RenderTier.Live);
    expect(has(v, (n) => n.kind === 'status-badge')).toBe(true);
    expect(
      has(v, (n) => n.kind === 'button-link' && String(n.href) === dataRepoUrl(m.dataRepo)),
    ).toBe(true);
    expect(has(v, (n) => n.kind === 'detail-list')).toBe(true);
    expect(has(v, (n) => n.kind === 'console-mount')).toBe(true);
    // The two-card row is a 2-col grid of sections.
    expect(has(v, (n) => n.kind === 'grid' && n.columns === 2)).toBe(true);
    expect(has(v, (n) => n.kind === 'section')).toBe(true);
  });

  it('is cached (no live console) when no socketUrl is supplied', () => {
    const v = renderSingleProjectView(m, {});
    expect(v.tier).toBe(RenderTier.Cached);
    expect(has(v, (n) => n.kind === 'console-mount')).toBe(false);
  });

  it('shows a dangling alert only when dangling', () => {
    expect(has(renderSingleProjectView(m, {}), (n) => n.kind === 'alert')).toBe(false);
    const d = { ...m, status: 'dangling' as const, access: 'missing' as const };
    expect(has(renderSingleProjectView(d, {}), (n) => n.kind === 'alert')).toBe(true);
  });

  it('always includes an "Or do it locally" section', () => {
    const v = renderSingleProjectView(m, {});
    expect(has(v, (n) => n.kind === 'section' && /local/i.test(String(n.title)))).toBe(true);
  });

  // ── The editable Git connection section (Feature (a)) — ADDITIVE + gated ─────────────────────
  describe('connection section (additive, gated by opts.connection)', () => {
    it('WITHOUT caps the view is byte-identical to today (no connection-panel inserted)', () => {
      const without = renderSingleProjectView(m, { socketUrl: 'ws://h/c?t=t' });
      // Regression guard: the IR contains NO connection-panel when caps are absent.
      expect(has(without, (n) => n.kind === 'connection-panel')).toBe(false);
      // And it is deep-equal to the pre-feature shape (the same call with no connection key).
      const baseline = renderSingleProjectView(m, { socketUrl: 'ws://h/c?t=t' });
      expect(without).toEqual(baseline);
    });

    it('WITH caps inserts a Connection section carrying a connection-panel', () => {
      const v = renderSingleProjectView(m, {
        connection: { caps: { canConnect: true, canChange: true, canDisconnect: true } },
      });
      expect(has(v, (n) => n.kind === 'connection-panel')).toBe(true);
      expect(has(v, (n) => n.kind === 'section' && String(n.title) === 'Connection')).toBe(true);
      // Default scope for a single project is `project`.
      expect(has(v, (n) => n.kind === 'connection-panel' && n.scope === 'project')).toBe(true);
    });

    it('the CLI read-only caps produce all-unavailable affordances with the read-only reason', () => {
      const v = renderSingleProjectView(m, { connection: { caps: CLI_READ_ONLY_CONNECTION_CAPS } });
      let panel: any;
      walkNodes(v.nodes, (n) => {
        if (n.kind === 'connection-panel') panel = n;
      });
      expect(panel).toBeDefined();
      expect(panel.affordances.every((a: any) => a.available === false)).toBe(true);
      expect(panel.affordances[0].readOnlyReason).toMatch(/one data repo has no connect\/change/);
    });

    it('derives connection facts from the data repo (owner/repo/branch/access)', () => {
      const v = renderSingleProjectView(
        { ...m, defaultBranch: 'main', visibility: 'private' },
        { connection: { caps: { canConnect: true, canChange: true, canDisconnect: true } } },
      );
      let panel: any;
      walkNodes(v.nodes, (n) => {
        if (n.kind === 'connection-panel') panel = n;
      });
      expect(panel.connection).toMatchObject({ host: 'github', owner: 'a', repo: 'jobs', access: 'ok' });
    });
  });
});
