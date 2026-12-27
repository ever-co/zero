/** @vitest-environment jsdom */
import { describe, expect, it, vi } from 'vitest';

// Mock @wterm/dom so hydrate() wires a fake terminal (no WASM, no network).
vi.mock('@wterm/dom', () => {
  class FakeWTerm {
    static instances: FakeWTerm[] = [];
    element: HTMLElement;
    onData: ((data: string) => void) | null = null;
    onResize: ((cols: number, rows: number) => void) | null = null;
    write = vi.fn();
    resize = vi.fn();
    focus = vi.fn();
    destroy = vi.fn();
    ready = false;
    init = vi.fn(async () => {
      this.ready = true;
      return this;
    });
    constructor(element: HTMLElement, options?: { onData?: (d: string) => void }) {
      this.element = element;
      this.onData = options?.onData ?? null;
      FakeWTerm.instances.push(this);
    }
  }
  return { WTerm: FakeWTerm };
});

// Minimal WebSocket stub — records construction + lets the test drive message/open events.
const sockets: FakeWS[] = [];
class FakeWS {
  static OPEN = 1;
  url: string;
  binaryType = '';
  readyState = 1;
  send = vi.fn();
  close = vi.fn();
  /** Was a terminal already initialised when this socket opened? */
  terminalReadyAtOpen: boolean;
  private listeners: Record<string, Array<(ev: { data?: unknown }) => void>> = {};
  constructor(url: string) {
    this.url = url;
    this.terminalReadyAtOpen = fakeWterm.instances.some((t) => t.ready);
    sockets.push(this);
  }
  addEventListener(type: string, cb: (ev: { data?: unknown }) => void): void {
    (this.listeners[type] ??= []).push(cb);
  }
  removeEventListener(type: string, cb: (ev: { data?: unknown }) => void): void {
    this.listeners[type] = (this.listeners[type] ?? []).filter((l) => l !== cb);
  }
  emit(type: string, ev: { data?: unknown } = {}): void {
    for (const l of this.listeners[type] ?? []) l(ev);
  }
}
(globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeWS;

import { WTerm } from '@wterm/dom';
import { hydrate } from '../src/client/entry.js';

const fakeWterm = WTerm as unknown as {
  instances: Array<{ write: ReturnType<typeof vi.fn>; ready: boolean }>;
};

const VIEW = {
  route: '/',
  title: 'jobs',
  tier: 'live',
  nodes: [
    { kind: 'heading', level: 1, text: 'jobs' },
    {
      kind: 'section',
      title: 'Console',
      body: [
        { kind: 'console-mount', projectName: 'jobs', socketUrl: 'ws://127.0.0.1:7017/console/jobs?t=t' },
      ],
    },
  ],
};

describe('hydrate (browser entry)', () => {
  it('mounts the Solid view into <main> and wires the console socket', async () => {
    sockets.length = 0;
    fakeWterm.instances.length = 0;
    document.body.innerHTML =
      `<main></main>` +
      `<script id="__ever_view" type="application/json">${JSON.stringify(VIEW)}</script>`;

    await hydrate(document);

    // Solid rendered into <main>.
    const main = document.querySelector('main')!;
    expect(main.innerHTML.length).toBeGreaterThan(0);
    expect(main.innerHTML).toContain('jobs');
    // The console mount slot is present, and NEVER an iframe.
    expect(main.querySelector('[data-console]')).not.toBeNull();
    expect(main.innerHTML).not.toContain('<iframe');

    // A socket was opened to the token-gated URL and a terminal mounted.
    expect(sockets).toHaveLength(1);
    expect(sockets[0]!.url).toBe('ws://127.0.0.1:7017/console/jobs?t=t');
    expect(fakeWterm.instances).toHaveLength(1);
    // The socket opens only once the terminal is ready: the relay's first frame (the output it held
    // before this browser attached) arrives right after the upgrade and must find a listener.
    expect(sockets[0]!.terminalReadyAtOpen).toBe(true);

    // Relay bytes pump into the terminal.
    sockets[0]!.emit('message', { data: new Uint8Array([104, 105]).buffer });
    expect(fakeWterm.instances[0]!.write).toHaveBeenCalled();
  });

  it('is a no-op when there is no embedded view JSON', async () => {
    sockets.length = 0;
    document.body.innerHTML = `<main></main>`;
    await hydrate(document);
    expect(sockets).toHaveLength(0);
  });
});
