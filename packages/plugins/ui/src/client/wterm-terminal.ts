/**
 * The real `wterm` terminal adapter (Phase 4.2) — closes the `TODO(M2)` in
 * `../console/wterm-client/index.ts`.
 *
 * Bridges the published `@wterm/dom` `WTerm` (a DOM web terminal with real selection / copy / find —
 * NOT an iframe, Constitution Principle 6) to this package's structural {@link WTermTerminal} port,
 * so `mountWtermClient(socket, terminal)` can pump relay bytes into a live console with zero changes.
 *
 * This module lives under `src/client/` — the browser-only bundle (built by Vite). The headless Node
 * core never imports it, so `@wterm/dom` stays an OPTIONAL client peer dependency and the `.` (core)
 * export remains dependency-free.
 */

import { WTerm } from '@wterm/dom';
import type { WTermTerminal } from '../console/wterm-client/index.js';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Options for {@link createWtermTerminal} — initial terminal geometry (defaults to wterm's own). */
export interface CreateWtermTerminalOptions {
  readonly cols?: number;
  readonly rows?: number;
}

/**
 * Construct a live `@wterm/dom` terminal inside `container` and adapt it to {@link WTermTerminal}.
 *
 * The two impedance mismatches handled here:
 *  - wterm emits user input as a UTF-8 *string* (`onData`), but the relay protocol is *bytes*; we
 *    encode on the way out and decode relay bytes on the way in.
 *  - wterm exposes a single `onData`/`onResize` callback slot, while the port is a multi-listener
 *    `onInput(listener) => unsubscribe`; we fan a private listener set out from the single slot so
 *    multiple consumers (and clean unsubscribe) work.
 *
 * `init()` is awaited so the WASM core is ready before the first `write`. In tests the WTerm module
 * is mocked, so no WASM is loaded.
 */
export async function createWtermTerminal(
  container: HTMLElement,
  options: CreateWtermTerminalOptions = {},
): Promise<WTermTerminal> {
  const inputListeners = new Set<(data: Uint8Array) => void>();
  const resizeListeners = new Set<(size: { cols: number; rows: number }) => void>();

  const wterm = new WTerm(container, {
    ...(options.cols !== undefined ? { cols: options.cols } : {}),
    ...(options.rows !== undefined ? { rows: options.rows } : {}),
    onData: (data: string) => {
      const bytes = encoder.encode(data);
      for (const listener of inputListeners) listener(bytes);
    },
    onResize: (cols: number, rows: number) => {
      for (const listener of resizeListeners) listener({ cols, rows });
    },
  });

  // Load the terminal core (WASM). Mocked terminals resolve immediately.
  await wterm.init();

  return {
    write(data: Uint8Array): void {
      // wterm accepts string | Uint8Array; decode so multi-byte sequences render correctly under
      // the stream option (`stream: true` preserves partial code points across chunks).
      wterm.write(decoder.decode(data, { stream: true }));
    },
    onInput(listener: (data: Uint8Array) => void): () => void {
      inputListeners.add(listener);
      return () => inputListeners.delete(listener);
    },
    onResize(listener: (size: { cols: number; rows: number }) => void): () => void {
      resizeListeners.add(listener);
      return () => resizeListeners.delete(listener);
    },
    dispose(): void {
      inputListeners.clear();
      resizeListeners.clear();
      wterm.destroy();
    },
  };
}
