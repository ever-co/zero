/** @jsxImportSource react */
/**
 * React renderer tests — the mirror of `render-solid.dom.test.tsx`.
 *
 * Renders the SAME single-project IR view through the React `DashboardView` and asserts the same
 * invariants the Solid suite does: shared `cva` theme classes, the token-gated console-mount slot
 * (never an iframe), the projected project name, and that an injected `components` override map is
 * honoured. Uses `react-dom/server.renderToStaticMarkup` (no DOM needed) so the assertions are robust
 * and the markup is directly comparable to the inert serializer + the Solid output.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DashboardView } from '../src/render-react/index.js';
import { renderSingleProjectView } from '../src/render/render-single-project.js';
import { singleProjectFromDataRepo } from '../src/model/single-project.js';

const model = singleProjectFromDataRepo({
  name: 'jobs',
  dataRepo: { host: 'github', owner: 'a', repo: 'jobs' },
});

describe('React renderer', () => {
  it('renders the single-project view with shared theme classes + console mount, no iframe', () => {
    const view = renderSingleProjectView(model, {
      socketUrl: 'ws://127.0.0.1:7017/console/jobs?t=t',
    });
    const html = renderToStaticMarkup(<DashboardView view={view} />);
    // cardClasses() / cva primitives — visual parity with the CLI's Solid surface.
    expect(html).toContain('rounded-xl');
    // The console mount slot carries the token-gated socket (never an iframe).
    expect(html).toContain('data-console');
    expect(html).toContain('ws://127.0.0.1:7017/console/jobs?t=t');
    expect(html).not.toContain('<iframe');
    // The project name is projected into the heading.
    expect(html).toContain('jobs');
  });

  it('renders a dangling alert when the project is dangling', () => {
    const dangling = { ...model, status: 'dangling' as const, access: 'missing' as const };
    const html = renderToStaticMarkup(
      <DashboardView view={renderSingleProjectView(dangling, {})} />,
    );
    expect(html).toContain('role="alert"');
  });

  it('honours an injected component override map', () => {
    const view = renderSingleProjectView(model, {});
    const html = renderToStaticMarkup(
      <DashboardView
        view={view}
        components={{ heading: () => <h1 data-overridden="yes">X</h1> }}
      />,
    );
    expect(html).toContain('data-overridden="yes"');
  });

  it('throws if an iframe node is smuggled into the view (Principle 6)', () => {
    const view = {
      ...renderSingleProjectView(model, {}),
      nodes: [{ kind: 'iframe' } as unknown as never],
    };
    expect(() => renderToStaticMarkup(<DashboardView view={view} />)).toThrowError(/Principle 6/);
  });
});
