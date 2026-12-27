/**
 * runtime-install.test.ts — runtime-install + additivity (acceptance #12, FR-009/FR-010, NFR-005).
 * `0 add mcp-apps` (an ever.yml selection diff) is picked up at boot as a ProtocolPoint contribution
 * with NO core rebuild and no build-graph entry; the other agent surfaces stay unchanged.
 * quickstart §1/§9.
 */
import { describe, expect, it } from 'vitest';
import { ProtocolPoint } from '@ever-zero/plugin';
import plugin from '../src/index.js';

/** A minimal in-memory accumulator standing in for the kernel's ProtocolPoint registry. */
function makeRegistry(seed: { id?: string; path?: string }[]) {
  const items = [...seed];
  return {
    items,
    get(point: typeof ProtocolPoint) {
      expect(point).toBe(ProtocolPoint); // accumulates on the SAME point — never edits the core
      return { add: (c: { id?: string; path?: string }) => void items.push(c) };
    },
    contributions: () => items,
  };
}

describe('runtime install + additivity', () => {
  it('appends as a ProtocolPoint contribution beside the day-0 surfaces (acceptance #12)', () => {
    // The day-0 surfaces are already registered (the kernel loaded them from ever.yml).
    const reg = makeRegistry([
      { id: 'mcp', path: '/mcp' },
      { id: 'rest', path: '/api' },
      { id: 'llms-txt', path: '/llms.txt' },
    ]);

    // Selecting `mcp-apps` (a reviewable ever.yml diff) loads + registers this plugin at boot.
    plugin.register?.(reg as never);

    const ids = reg.contributions().map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining(['mcp', 'rest', 'llms-txt', 'mcp-apps']));
  });

  it('does not disable or replace any existing surface (FR-010, additive)', () => {
    const reg = makeRegistry([
      { id: 'mcp', path: '/mcp' },
      { id: 'rest', path: '/api' },
      { id: 'llms-txt', path: '/llms.txt' },
    ]);
    const before = reg.contributions().length;
    plugin.register?.(reg as never);
    // Exactly ONE new contribution was added; none was removed/overwritten.
    expect(reg.contributions().length).toBe(before + 1);
    expect(reg.contributions().filter((c) => c.id === 'mcp')).toHaveLength(1);
  });

  it('mounts at a stable, conflict-checkable token path (Principle 11)', () => {
    const reg = makeRegistry([]);
    plugin.register?.(reg as never);
    expect(reg.contributions()[0]?.path).toBe('/mcp-apps');
  });
});
