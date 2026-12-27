/** @vitest-environment jsdom */
import { describe, expect, it, vi } from 'vitest';

// Mock the published `@wterm/dom` WTerm so the adapter is exercised creds-free, with no WASM load.
// The fake class is defined INSIDE the factory (vi.mock is hoisted, so it cannot close over
// module-level variables); constructed instances are exposed via a static array on the class, read
// back through the mocked module.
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
    init = vi.fn(async () => this);
    constructor(element: HTMLElement, options?: { onData?: (d: string) => void; onResize?: (c: number, r: number) => void }) {
      this.element = element;
      this.onData = options?.onData ?? null;
      this.onResize = options?.onResize ?? null;
      FakeWTerm.instances.push(this);
    }
  }
  return { WTerm: FakeWTerm };
});

import { WTerm } from '@wterm/dom';
import { createWtermTerminal } from '../src/client/wterm-terminal.js';

// Typed view of the mocked class's instance recorder.
const fake = WTerm as unknown as { instances: Array<{
  onData: ((d: string) => void) | null;
  onResize: ((c: number, r: number) => void) | null;
  write: ReturnType<typeof vi.fn>;
  destroy: ReturnType<typeof vi.fn>;
}> };

describe('createWtermTerminal', () => {
  it('adapts @wterm/dom to the WTermTerminal port', async () => {
    fake.instances.length = 0;
    const container = document.createElement('div');
    const term = await createWtermTerminal(container);
    const wterm = fake.instances[0]!;

    // write() forwards bytes to the underlying terminal.
    term.write(new Uint8Array([104, 105])); // "hi"
    expect(wterm.write).toHaveBeenCalledTimes(1);

    // dispose() tears the terminal down.
    expect(typeof term.dispose).toBe('function');
    term.dispose();
    expect(wterm.destroy).toHaveBeenCalledTimes(1);
  });

  it('routes user keystrokes through onInput as bytes', async () => {
    fake.instances.length = 0;
    const term = await createWtermTerminal(document.createElement('div'));
    const wterm = fake.instances[0]!;
    const seen: Uint8Array[] = [];
    const off = term.onInput((bytes) => seen.push(bytes));

    // wterm emits input as a string; the adapter encodes it to bytes for the relay.
    wterm.onData?.('x');
    expect(seen).toHaveLength(1);
    expect(Array.from(seen[0]!)).toEqual([120]); // "x"

    // unsubscribe stops delivery.
    off();
    wterm.onData?.('y');
    expect(seen).toHaveLength(1);
    term.dispose();
  });

  it('forwards resize events through onResize', async () => {
    fake.instances.length = 0;
    const term = await createWtermTerminal(document.createElement('div'));
    const wterm = fake.instances[0]!;
    const sizes: Array<{ cols: number; rows: number }> = [];
    term.onResize?.((size) => sizes.push(size));
    wterm.onResize?.(120, 40);
    expect(sizes).toEqual([{ cols: 120, rows: 40 }]);
    term.dispose();
  });
});
