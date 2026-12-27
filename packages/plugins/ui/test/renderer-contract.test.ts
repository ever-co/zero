import { describe, expect, it } from 'vitest';
import { renderNodeWith, type ComponentMap } from '../src/render/renderer-contract.js';
import type { DashboardNode } from '../src/render/kit/catalog.js';

const fake: ComponentMap<string> = {
  heading: (n) => `H${n.level}(${n.text})`,
  text: (n) => `T(${n.text})`,
  section: (_n, kids) => `S[${kids.join(',')}]`,
  fallback: () => '',
};

describe('renderNodeWith (framework-neutral renderer contract)', () => {
  it('maps IR → component tree via the injected map', () => {
    const out = renderNodeWith(
      {
        kind: 'section',
        title: 's',
        body: [
          { kind: 'heading', level: 1, text: 'Hi' },
          { kind: 'text', text: 'yo' },
        ],
      } as DashboardNode,
      fake,
    );
    expect(out).toBe('S[H1(Hi),T(yo)]');
  });

  it('drops unknown kinds via fallback (never throws)', () => {
    const out = renderNodeWith({ kind: 'mystery-kind' } as unknown as DashboardNode, fake);
    expect(out).toBe('');
  });

  it('uses fallback for known kinds the map omits', () => {
    const out = renderNodeWith({ kind: 'badge', tone: 'ok', text: 'live' } as DashboardNode, fake);
    expect(out).toBe('');
  });

  it('recurses container children (grid items)', () => {
    const map: ComponentMap<string> = {
      ...fake,
      grid: (_n, kids) => `G[${kids.join('|')}]`,
    };
    const out = renderNodeWith(
      {
        kind: 'grid',
        columns: 2,
        items: [
          { kind: 'text', text: 'a' },
          { kind: 'text', text: 'b' },
        ],
      } as DashboardNode,
      map,
    );
    expect(out).toBe('G[T(a)|T(b)]');
  });

  it('throws if an iframe node is smuggled into the IR (Principle 6)', () => {
    expect(() =>
      renderNodeWith(
        {
          kind: 'section',
          body: [{ kind: 'iframe' } as unknown as DashboardNode],
        } as DashboardNode,
        fake,
      ),
    ).toThrowError(/Principle 6/);
  });
});
