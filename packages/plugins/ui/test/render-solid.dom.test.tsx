/** @vitest-environment jsdom */
import { describe, expect, it } from 'vitest';
import { render } from 'solid-js/web';
import { DashboardView } from '../src/render-solid/index.jsx';
import { renderSingleProjectView } from '../src/render/render-single-project.js';
import { singleProjectFromDataRepo } from '../src/model/single-project.js';

/** Mount a view into a detached container and return its serialized HTML + a cleanup. */
function mount(node: () => unknown): { html: string; dispose: () => void } {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const dispose = render(node as () => any, host);
  return { html: host.innerHTML, dispose: () => { dispose(); host.remove(); } };
}

describe('Solid renderer', () => {
  const model = singleProjectFromDataRepo({
    name: 'jobs',
    dataRepo: { host: 'github', owner: 'a', repo: 'jobs' },
  });

  it('renders the single-project view with shared theme classes + console mount, no iframe', () => {
    const view = renderSingleProjectView(model, {
      socketUrl: 'ws://127.0.0.1:7017/console/jobs?t=t',
    });
    const { html, dispose } = mount(() => DashboardView({ view }));
    // cardClasses() / cva primitives — visual parity with the Platform.
    expect(html).toContain('rounded-xl');
    // The console mount slot carries the token-gated socket (never an iframe).
    expect(html).toContain('data-console');
    expect(html).toContain('ws://127.0.0.1:7017/console/jobs?t=t');
    expect(html).not.toContain('<iframe');
    // The project name is projected into the heading.
    expect(html).toContain('jobs');
    dispose();
  });

  it('renders a dangling alert when the project is dangling', () => {
    const dangling = { ...model, status: 'dangling' as const, access: 'missing' as const };
    const { html, dispose } = mount(() =>
      DashboardView({ view: renderSingleProjectView(dangling, {}) }),
    );
    expect(html).toContain('role="alert"');
    dispose();
  });

  it('honours an injected component override map', () => {
    const view = renderSingleProjectView(model, {});
    const { html, dispose } = mount(() =>
      DashboardView({
        view,
        components: { heading: () => <h1 data-overridden="yes">X</h1> },
      }),
    );
    expect(html).toContain('data-overridden="yes"');
    dispose();
  });
});
