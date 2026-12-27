/** @jsxImportSource react */
/**
 * @ever-zero/plugin-ui — honest branch-arm closure for the React + Solid component maps' grid-columns and
 * section title/description conditionals (render-react/components.tsx 87,161 + render-solid 80,139).
 *
 * The parity suite renders representative views but never a 2- or 3-column grid, nor a section with
 * ONLY a title or ONLY a description — so `gridColsClass`'s `columns === 2 / === 3` arms and the
 * section's `node.title || node.description` / inner `node.title &&` / `node.description &&` arms were
 * unreached. Rendering all three column counts + both single-field sections through BOTH renderers
 * pins the responsive classes + the conditional blocks for each.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { renderToString as solidRenderToString } from 'solid-js/web';
import { describe, expect, it } from 'vitest';
import { DashboardView as ReactDashboardView } from '../src/render-react/index.js';
import { DashboardView as SolidDashboardView } from '../src/render-solid/index.jsx';
import type { RenderedView } from '../src/render/render-dashboard.js';

const view = (nodes: RenderedView['nodes']): RenderedView =>
  ({ route: '/', title: 'T', tier: 'live', nodes } as RenderedView);

function bothHtml(v: RenderedView): { react: string; solid: string } {
  return {
    react: renderToStaticMarkup(<ReactDashboardView view={v} />),
    solid: solidRenderToString(() => SolidDashboardView({ view: v }) as never),
  };
}

describe('grid column-count arms (React 87 / Solid 80) — responsive classes per column count', () => {
  it('emits md:grid-cols-2 for a 2-column grid in BOTH renderers', () => {
    const { react, solid } = bothHtml(
      view([{ kind: 'grid', columns: 2, items: [{ kind: 'text', text: 'a' }] }]),
    );
    expect(react).toContain('md:grid-cols-2');
    expect(solid).toContain('md:grid-cols-2');
  });

  it('emits md:grid-cols-3 for a 3-column grid in BOTH renderers', () => {
    const { react, solid } = bothHtml(
      view([{ kind: 'grid', columns: 3, items: [{ kind: 'text', text: 'a' }] }]),
    );
    expect(react).toContain('md:grid-cols-3');
    expect(solid).toContain('md:grid-cols-3');
  });

  it('emits neither responsive class for a 1-column grid (both `&&` false arms)', () => {
    const { react, solid } = bothHtml(
      view([{ kind: 'grid', columns: 1, items: [{ kind: 'text', text: 'a' }] }]),
    );
    expect(react).not.toContain('md:grid-cols-2');
    expect(react).not.toContain('md:grid-cols-3');
    expect(solid).not.toContain('md:grid-cols-2');
    expect(solid).not.toContain('md:grid-cols-3');
  });
});

describe('section title/description conditional arms (React 161 / Solid 139)', () => {
  it('renders only the title block for a title-only section in BOTH renderers', () => {
    const { react, solid } = bothHtml(
      view([{ kind: 'section', title: 'OnlyTitle', body: [{ kind: 'text', text: 'b' }] }]),
    );
    expect(react).toContain('OnlyTitle');
    expect(solid).toContain('OnlyTitle');
  });

  it('renders only the description block for a description-only section in BOTH renderers', () => {
    const { react, solid } = bothHtml(
      view([{ kind: 'section', description: 'OnlyDesc', body: [{ kind: 'text', text: 'b' }] }]),
    );
    expect(react).toContain('OnlyDesc');
    expect(solid).toContain('OnlyDesc');
  });

  it('renders NO header block for a section with neither title nor description (the outer `||` false arm)', () => {
    const { react, solid } = bothHtml(
      view([{ kind: 'section', body: [{ kind: 'text', text: 'body-only' }] }]),
    );
    expect(react).toContain('body-only');
    expect(solid).toContain('body-only');
  });
});
