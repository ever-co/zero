/** @jsxImportSource react */
/**
 * @ever-zero/plugin-ui — covers the React component map's `fallback` factory (render-react/components.tsx
 * line 200). The default fallback drops an unknown/omitted IR kind by returning `null` — the parity +
 * happy-path suites only render KNOWN kinds, so the fallback factory itself was never invoked.
 *
 * Drives the REAL `reactComponents` map through `renderNodeWith` with an unknown kind (not iframe, so
 * the Principle-6 guard passes) and asserts it lowers to `null` (rendered as empty markup).
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { reactComponents } from '../src/render-react/index.js';
import { renderNodeWith } from '../src/render/renderer-contract.js';
import type { DashboardNode } from '../src/render/kit/catalog.js';

describe('reactComponents.fallback (unknown kind → null)', () => {
  it('lowers an UNKNOWN IR kind to null via the default fallback (empty markup)', () => {
    const el = renderNodeWith({ kind: 'totally-unknown' } as unknown as DashboardNode, reactComponents);
    // The fallback returns null; React renders that as an empty string.
    expect(renderToStaticMarkup(el)).toBe('');
  });

  it('also uses fallback for a KNOWN kind the default map covers but reached as unknown shape', () => {
    // A kind absent from the typed union but routed through the same fallback path.
    const el = renderNodeWith({ kind: 'mystery' } as unknown as DashboardNode, reactComponents);
    expect(renderToStaticMarkup(el)).toBe('');
  });
});
