/**
 * The browser bundle entry (Phase 4.3) — Vite builds this to `dist/client/client.js`.
 *
 * The server emits inert HTML (`render/project-html.ts`) plus an embedded `<script id="__ever_view"
 * type="application/json">` carrying the {@link RenderedView} IR. This entry reads that JSON, mounts
 * the live **Solid** {@link DashboardView} into `<main>` (replacing the inert markup), then for every
 * console mount slot it rendered (`[data-console]`) opens the token-gated relay socket and attaches a
 * real `@wterm/dom` terminal via {@link mountWtermClient}. NO `<iframe>` anywhere (Principle 6): the
 * console is a DOM web terminal.
 *
 * Browser-only — the headless Node core never imports this module (it is excluded from `tsc` and
 * built solely by `vite.client.config.ts`).
 */

import { render } from 'solid-js/web';
import type { RenderedView } from '../render/render-dashboard.js';
import { mountWtermClient, type WTermClient } from '../console/wterm-client/index.js';
import { DashboardView } from '../render-solid/index.jsx';
import { createWtermTerminal } from './wterm-terminal.js';

/** The id of the `<script type="application/json">` element the server embeds the view IR in. */
const VIEW_SCRIPT_ID = '__ever_view';

/** Read + parse the embedded view IR, or `null` when absent/unparseable (hydrate becomes a no-op). */
function readEmbeddedView(doc: Document): RenderedView | null {
  const el = doc.getElementById(VIEW_SCRIPT_ID);
  if (!el?.textContent) return null;
  try {
    return JSON.parse(el.textContent) as RenderedView;
  } catch {
    return null;
  }
}

/**
 * Wire every `[data-console]` slot under `root` to its relay socket + a live terminal. Returns the
 * mounted clients so a caller (or HMR teardown) can dispose them. Async because the wterm core loads
 * its WASM in `createWtermTerminal`.
 */
async function wireConsoles(root: ParentNode): Promise<WTermClient[]> {
  const clients: WTermClient[] = [];
  const slots = root.querySelectorAll<HTMLElement>('[data-console]');
  for (const slot of slots) {
    const socketUrl = slot.dataset.socket;
    if (!socketUrl) continue;
    // The terminal first, then the socket: the relay sends the output it held right after the
    // upgrade, and only `mountWtermClient` listens for it. A socket opened while the WASM core was
    // still loading dropped that first frame, so the console opened blank.
    const terminal = await createWtermTerminal(slot);
    const socket = new WebSocket(socketUrl);
    clients.push(mountWtermClient(socket, terminal));
  }
  return clients;
}

/**
 * Hydrate the server-rendered document: mount the Solid view into `<main>` and start every console.
 * Safe to call once on load. Returns the live console clients (empty when there is no view or no
 * console). A missing `<main>` or missing view IR makes this a no-op.
 */
export async function hydrate(doc: Document = document): Promise<WTermClient[]> {
  const view = readEmbeddedView(doc);
  const main = doc.querySelector('main');
  if (!view || !main) return [];

  // Replace the inert server markup with the live Solid tree (client render, not SSR hydration:
  // the inert HTML is a cache-first baseline, the Solid tree is the interactive surface).
  main.innerHTML = '';
  render(() => DashboardView({ view }) as unknown as Element, main);

  // Consoles live inside the freshly-rendered Solid tree.
  return wireConsoles(main);
}

// Auto-run in the browser (not under tests, which import { hydrate } and drive it explicitly).
// Genuinely unreachable under any Node/vitest run: `process` is always defined there, so the guard's
// true arm only fires in a real browser global scope (no `process`) — justified v8-ignore.
/* v8 ignore next 3 */
if (typeof document !== 'undefined' && typeof process === 'undefined') {
  void hydrate(document);
}
