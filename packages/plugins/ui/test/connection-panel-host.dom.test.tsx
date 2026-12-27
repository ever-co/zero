/** @vitest-environment jsdom */
/**
 * The connection-panel host binding (Feature (a)) in the LIVE Solid renderer.
 *
 * When a `host` is threaded into `DashboardView`, a connection-panel form submit is intercepted and
 * routed to `host.onAction(intent, payload)` (the inert POST is prevented). When NO host is bound the
 * form keeps its inert `action`/`method` (the progressive-enhancement fallback) — so a host-less
 * caller still compiles + renders. Both are asserted here against a real jsdom DOM.
 */
import { describe, expect, it, vi } from 'vitest';
import { render } from 'solid-js/web';
import { DashboardView } from '../src/render-solid/index.jsx';
import { buildConnectionPanel } from '../src/render/actions/contract.js';
import type { ActionBinding } from '../src/render/actions/contract.js';
import type { RenderedView } from '../src/render/render-dashboard.js';

function view(caps = { canConnect: true, canChange: true, canDisconnect: true }): RenderedView {
  return {
    route: '/',
    title: 'connection',
    tier: 'cached' as RenderedView['tier'],
    nodes: [
      buildConnectionPanel({
        scope: 'project',
        connection: { host: 'github', owner: 'acme', repo: 'jobs', branch: 'main', status: 'connected', access: 'ok' },
        caps,
        routes: { connect: '/c', change: '/ch', disconnect: '/d' },
      }),
    ],
  };
}

function mount(node: () => unknown): { host: HTMLElement; dispose: () => void } {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const dispose = render(node as () => any, el);
  return { host: el, dispose: () => { dispose(); el.remove(); } };
}

describe('connection-panel host binding (Solid DOM)', () => {
  it('calls host.onAction({intent, payload}) on the connect form submit', async () => {
    const onAction = vi.fn<ActionBinding['onAction']>().mockResolvedValue({ ok: true });
    const host: ActionBinding = { onAction };
    const { host: container, dispose } = mount(() => DashboardView({ view: view(), host }));

    const connectForm = container.querySelector<HTMLFormElement>('form[data-intent="connection.connect"]')!;
    expect(connectForm).toBeTruthy();
    // owner/repo/branch are now host-filled `<select>`s (asyncSource) with no static options — simulate
    // the host injecting the actor's owners/repos, then pick them so (a) the required selects pass
    // constraint validation on submit and (b) the payload carries real, user-chosen values.
    const fill = (name: string, value: string): void => {
      const sel = connectForm.querySelector<HTMLSelectElement>(`select[name="${name}"]`)!;
      expect(sel).toBeTruthy();
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = value;
      sel.appendChild(opt);
      sel.value = value;
    };
    fill('owner', 'newowner');
    fill('repo', 'jobs'); // `repo` is required — give it a selectable value so validation passes

    connectForm.requestSubmit
      ? connectForm.requestSubmit()
      : connectForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    expect(onAction).toHaveBeenCalledTimes(1);
    const [intent, payload] = onAction.mock.calls[0]!;
    expect(intent).toBe('connection.connect');
    // host is the static-select (prefilled 'github'); owner is the host-filled select the user picked.
    expect(payload).toMatchObject({ host: 'github', owner: 'newowner' });
    // the type-to-confirm field is never in the payload
    expect(payload).not.toHaveProperty('confirm');
    dispose();
  });

  it('does NOT include the confirm field in the disconnect payload', () => {
    const onAction = vi.fn<ActionBinding['onAction']>().mockResolvedValue({ ok: true });
    const { host: container, dispose } = mount(() => DashboardView({ view: view(), host: { onAction } }));
    const dform = container.querySelector<HTMLFormElement>('form[data-intent="connection.disconnect"]')!;
    const confirmInput = dform.querySelector<HTMLInputElement>('input[name="confirm"]')!;
    // type the confirmation so the submit button enables
    confirmInput.value = 'acme/jobs';
    confirmInput.dispatchEvent(new Event('input', { bubbles: true }));
    dform.requestSubmit
      ? dform.requestSubmit()
      : dform.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(onAction).toHaveBeenCalledTimes(1);
    const [intent, payload] = onAction.mock.calls[0]!;
    expect(intent).toBe('connection.disconnect');
    expect(payload).not.toHaveProperty('confirm');
    dispose();
  });

  it('WITHOUT a host the form keeps its inert POST action (no onAction, falls back)', () => {
    const { host: container, dispose } = mount(() => DashboardView({ view: view() }));
    const connectForm = container.querySelector<HTMLFormElement>('form[data-intent="connection.connect"]')!;
    // The inert progressive-enhancement baseline: method=post + the bound endpoint.
    expect(connectForm.getAttribute('method')).toBe('post');
    expect(connectForm.getAttribute('action')).toBe('/c');
    dispose();
  });

  it('renders read-only affordances (disabled buttons, no live forms) when caps are all false', () => {
    const ro = view({ canConnect: false, canChange: false, canDisconnect: false });
    const { host: container, dispose } = mount(() => DashboardView({ view: ro, host: { onAction: vi.fn() } }));
    expect(container.querySelectorAll('form[data-intent]')).toHaveLength(0);
    const disabled = container.querySelectorAll('button[disabled]');
    expect(disabled.length).toBe(3);
    dispose();
  });
});
