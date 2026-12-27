/** @vitest-environment jsdom */
/**
 * @ever-zero/plugin-ui — covers the Solid component map's `fallback` factory (render-solid/components.tsx
 * line 174). Mirrors the React fallback test: an unknown (non-iframe) IR kind routes through the SAME
 * `renderNodeWith` walk to `map.fallback`, which returns `null` (renders nothing). The happy-path
 * Solid suite only renders known kinds, so the default fallback was never invoked.
 */
import { describe, expect, it } from 'vitest';
import { render } from 'solid-js/web';
import { DashboardView } from '../src/render-solid/index.jsx';
import type { RenderedView } from '../src/render/render-dashboard.js';

function mount(node: () => unknown): { html: string; dispose: () => void } {
  const host = document.createElement('div');
  document.body.appendChild(host);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const dispose = render(node as () => any, host);
  return { html: host.innerHTML, dispose: () => { dispose(); host.remove(); } };
}

describe('solidComponents.fallback (unknown kind → null)', () => {
  it('drops an UNKNOWN IR kind via the default fallback (renders no markup for it)', () => {
    const view: RenderedView = {
      route: '/',
      title: 't',
      tier: 'live',
      nodes: [
        { kind: 'heading', level: 1, text: 'Known' },
        // An unknown kind (not iframe) → renderNodeWith → solidComponents.fallback → null.
        { kind: 'totally-unknown' } as unknown as RenderedView['nodes'][number],
      ],
    } as RenderedView;
    const { html, dispose } = mount(() => DashboardView({ view }));
    // The known heading rendered; the unknown kind contributed nothing.
    expect(html).toContain('Known');
    expect(html).not.toContain('totally-unknown');
    dispose();
  });
});
