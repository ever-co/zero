/** @vitest-environment jsdom */
/**
 * @ever-zero/plugin-ui — REAL edge-arm coverage for the browser bundle entry (client/entry.tsx).
 *
 * Drives the live `hydrate()` against jsdom for the arms the happy-path suite
 * (`client-entry.dom.test.tsx`) does not reach:
 *   - a MALFORMED `#__ever_view` JSON body → `readEmbeddedView` catch → `null` → hydrate no-ops
 *     (entry.tsx lines 31-32 + the `!view` arm);
 *   - a `[data-console]` slot WITHOUT a `data-socket` → `wireConsoles` `continue` arm (no socket opened);
 *   - a present view but NO `<main>` element → the `!main` arm of the early no-op return.
 *
 * Creds-free: `@wterm/dom` + `WebSocket` are stubbed exactly as the sibling suite does (no WASM, no
 * network). The browser AUTO-RUN block (entry.tsx 73-75, `typeof process === 'undefined'`) is the one
 * arm tests cannot reach — `process` is always defined under vitest — so it is justified-ignored at
 * the source with a single-line v8 hint; everything else here is exercised through real behaviour.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@wterm/dom', () => {
  class FakeWTerm {
    element: HTMLElement;
    write = vi.fn();
    resize = vi.fn();
    focus = vi.fn();
    destroy = vi.fn();
    init = vi.fn(async () => this);
    constructor(element: HTMLElement) {
      this.element = element;
    }
  }
  return { WTerm: FakeWTerm };
});

const sockets: FakeWS[] = [];
class FakeWS {
  static OPEN = 1;
  url: string;
  binaryType = '';
  readyState = 1;
  send = vi.fn();
  close = vi.fn();
  constructor(url: string) {
    this.url = url;
    sockets.push(this);
  }
  addEventListener(): void {}
  removeEventListener(): void {}
}
(globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeWS;

import { hydrate } from '../src/client/entry.js';

describe('hydrate() — edge arms (malformed view, socket-less console slot, missing main)', () => {
  it('no-ops on a MALFORMED embedded view JSON (the catch returns null)', async () => {
    sockets.length = 0;
    document.body.innerHTML =
      `<main><p>inert</p></main>` +
      `<script id="__ever_view" type="application/json">{ this is : not json ]</script>`;

    const clients = await hydrate(document);

    // Unparseable IR → readEmbeddedView() catch → null → hydrate is a no-op: <main> untouched, no socket.
    expect(clients).toEqual([]);
    expect(document.querySelector('main')!.innerHTML).toContain('inert');
    expect(sockets).toHaveLength(0);
  });

  it('renders the Solid view but opens NO socket for a console slot missing data-socket', async () => {
    sockets.length = 0;
    // A view whose console-mount carries an EMPTY socketUrl → the rendered slot has no data-socket →
    // wireConsoles hits its `if (!socketUrl) continue` arm and opens nothing.
    const VIEW = {
      route: '/',
      title: 'jobs',
      tier: 'live',
      nodes: [
        {
          kind: 'section',
          title: 'Console',
          body: [{ kind: 'console-mount', projectName: 'jobs', socketUrl: '' }],
        },
      ],
    };
    document.body.innerHTML =
      `<main></main>` +
      `<script id="__ever_view" type="application/json">${JSON.stringify(VIEW)}</script>`;

    const clients = await hydrate(document);

    // The Solid tree mounted (a [data-console] slot exists) but no socket was opened (continue arm).
    expect(document.querySelector('[data-console]')).not.toBeNull();
    expect(sockets).toHaveLength(0);
    expect(clients).toEqual([]);
  });

  it('no-ops when a valid view exists but the document has no <main>', async () => {
    sockets.length = 0;
    const VIEW = { route: '/', title: 't', tier: 'live', nodes: [{ kind: 'heading', level: 1, text: 't' }] };
    // No <main> in the body → the `!main` arm returns [] before any render.
    document.body.innerHTML =
      `<div></div>` +
      `<script id="__ever_view" type="application/json">${JSON.stringify(VIEW)}</script>`;

    const clients = await hydrate(document);
    expect(clients).toEqual([]);
    expect(sockets).toHaveLength(0);
  });
});
