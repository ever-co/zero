/** @vitest-environment jsdom */
/**
 * @ever-zero/plugin-ui — covers the `cols`/`rows` option spread arms of createWtermTerminal
 * (client/wterm-terminal.ts lines 47-48). The sibling suite always constructs with no size options,
 * so the `options.cols !== undefined ? { cols } : {}` (and rows) TRUE arms were never taken.
 *
 * A mock `@wterm/dom` records the full constructor options so we can assert the explicit size flowed
 * through; and a no-options construction proves the FALSE (empty-spread) arm too.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@wterm/dom', () => {
  class FakeWTerm {
    static lastOptions: Record<string, unknown> | undefined;
    element: HTMLElement;
    write = vi.fn();
    resize = vi.fn();
    focus = vi.fn();
    destroy = vi.fn();
    init = vi.fn(async () => this);
    constructor(element: HTMLElement, options?: Record<string, unknown>) {
      this.element = element;
      FakeWTerm.lastOptions = options;
    }
  }
  return { WTerm: FakeWTerm };
});

import { WTerm } from '@wterm/dom';
import { createWtermTerminal } from '../src/client/wterm-terminal.js';

const fake = WTerm as unknown as { lastOptions: Record<string, unknown> | undefined };

describe('createWtermTerminal — cols/rows option spread arms', () => {
  it('passes explicit cols + rows through to the underlying terminal (the TRUE spread arms)', async () => {
    fake.lastOptions = undefined;
    const term = await createWtermTerminal(document.createElement('div'), { cols: 132, rows: 43 });
    expect(fake.lastOptions?.cols).toBe(132);
    expect(fake.lastOptions?.rows).toBe(43);
    term.dispose();
  });

  it('omits cols/rows when no size options are given (the FALSE empty-spread arms)', async () => {
    fake.lastOptions = undefined;
    const term = await createWtermTerminal(document.createElement('div'));
    expect(fake.lastOptions).toBeDefined();
    expect('cols' in (fake.lastOptions ?? {})).toBe(false);
    expect('rows' in (fake.lastOptions ?? {})).toBe(false);
    term.dispose();
  });
});
