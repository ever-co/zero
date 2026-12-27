/**
 * emit-bundle-escaping.test.ts — the day-0 inert-script escaping is hardened + roundtrips (FR-012).
 *
 * The fallback inlines the plan as inert JSON inside `<script type="application/json">`. The escaping
 * must (a) neutralise `<`/`>` so the data block can never be closed early, (b) neutralise the
 * U+2028/U+2029 line separators (valid JSON, but break a <script> body in some legacy parsers), and
 * (c) remain valid JSON that decodes back to the original values. Complements emit-bundle.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { emitBundle, isSelfContained } from '../src/emit-bundle.js';
import type { RenderKit, UIPlan } from '../src/types.js';

const bareKit: RenderKit = { id: 'kit', version: '0' };

/** Pull the inert JSON payload out of the emitted bundle's data script. */
function extractPayload(html: string): string {
  const m = html.match(/<script type="application\/json" id="mcp-app-plan">([\s\S]*?)<\/script>/);
  if (!m) throw new Error('no inert plan script found');
  return m[1]!;
}

describe('day-0 inert-script escaping', () => {
  it('escapes a U+2028 line separator embedded in plan DATA (defence-in-depth)', () => {
    const sep = String.fromCharCode(0x2028);
    const plan: UIPlan = {
      catalogId: 'kit-html',
      root: { component: 'X', props: { title: `line1${sep}line2` } },
    };
    const bundle = emitBundle(plan, bareKit);
    if ('text' in bundle) {
      // The raw separator byte must NOT appear in the emitted HTML.
      expect(bundle.text.includes(sep)).toBe(false);
      // It is present only as a backslash-u2028 escape inside the JSON data.
      expect(bundle.text).toContain('\\u2028');
    }
  });

  it('escapes a U+2029 paragraph separator embedded in plan DATA', () => {
    const sep = String.fromCharCode(0x2029);
    const plan: UIPlan = { root: { component: 'X', props: { title: `a${sep}b` } } };
    const bundle = emitBundle(plan, bareKit);
    if ('text' in bundle) {
      expect(bundle.text.includes(sep)).toBe(false);
      expect(bundle.text).toContain('\\u2029');
    }
  });

  it('the escaped payload is still valid JSON that decodes back to the original value (FR-012)', () => {
    const sep = String.fromCharCode(0x2028);
    const original = `</script><img>${sep}tail`;
    const plan: UIPlan = { root: { component: 'X', props: { title: original } } };
    const bundle = emitBundle(plan, bareKit);
    if ('text' in bundle) {
      const payload = extractPayload(bundle.text);
      const decoded = JSON.parse(payload) as {
        root: { props: { title: string } };
      };
      // The JSON decodes back to EXACTLY the original string (escapes are lossless).
      expect(decoded.root.props.title).toBe(original);
      // ...yet the raw bundle never exposes a live </script> or separator byte.
      expect(bundle.text).not.toContain('</script><img');
      expect(bundle.text.includes(sep)).toBe(false);
      expect(isSelfContained(bundle.text)).toBe(true);
    }
  });
});
