/**
 * emit-bundle.test.ts — self-contained + inert + host-agnostic bundle (acceptance #1/#8).
 * FR-003, NFR-007, quickstart §2.
 */
import { describe, expect, it } from 'vitest';
import { emitBundle, isSelfContained } from '../src/emit-bundle.js';
import { groundedPlan, kit } from './fixtures/index.js';
import type { RenderKit, UIPlan } from '../src/types.js';

describe('emitBundle — inert, self-contained, host-agnostic', () => {
  it('reuses the render kit lowering (FR-003, §58)', () => {
    const bundle = emitBundle(groundedPlan, kit);
    expect('text' in bundle).toBe(true);
    if ('text' in bundle) expect(bundle.text).toContain('mcp-app-root');
  });

  it('is self-contained — no <script src> to a foreign origin (FR-003)', () => {
    const bundle = emitBundle(groundedPlan, kit);
    if ('text' in bundle) expect(isSelfContained(bundle.text)).toBe(true);
  });

  it('contains no iframe — the host frames it (FR-015)', () => {
    const bundle = emitBundle(groundedPlan, kit);
    if ('text' in bundle) expect(bundle.text).not.toContain('<iframe');
  });

  it('the day-0 fallback (no kit lowering) is still inert + self-contained (day-0 seam)', () => {
    const bareKit: RenderKit = { id: 'kit', version: '0' };
    const bundle = emitBundle(groundedPlan, bareKit);
    if ('text' in bundle) {
      expect(isSelfContained(bundle.text)).toBe(true);
      expect(bundle.text).not.toContain('<iframe');
      // the only live surface marker is the ui/* bridge boot — no inline executable script
      expect(bundle.text).toContain('data-mcp-ui-bridge="ext-apps"');
      expect(bundle.text).toContain('application/json'); // plan inlined as inert data, not code
    }
  });

  it('is host-agnostic — bakes in no host sandbox/Permissions-Policy (NFR-007)', () => {
    const bundle = emitBundle(groundedPlan, kit);
    if ('text' in bundle) {
      expect(bundle.text.toLowerCase()).not.toContain('permissions-policy');
      expect(bundle.text.toLowerCase()).not.toContain('skybridge');
    }
  });

  it('base64 blob delivery round-trips to the same HTML (FR-002)', () => {
    const text = emitBundle(groundedPlan, kit, 'text');
    const blob = emitBundle(groundedPlan, kit, 'blob');
    if ('text' in text && 'blob' in blob) {
      expect(Buffer.from(blob.blob, 'base64').toString('utf8')).toBe(text.text);
    }
  });

  it('the day-0 fallback is byte-deterministic regardless of NESTED key insertion order (FR-012)', () => {
    const bareKit: RenderKit = { id: 'kit', version: '0' };
    // Two structurally-identical plans whose nested `meta`/`root` keys are inserted in different
    // orders. A flat top-level key sort would NOT make these equal; the deep key-order collection does.
    const planA: UIPlan = {
      catalogId: 'kit-html',
      catalogVersion: '1.0.0',
      meta: { intent: 'jobs-board', dataVersion: 'v42', seed: 'seed-1' },
      root: { component: 'JobsBoard', props: { title: 'Open roles' } },
    };
    const planB: UIPlan = {
      // top-level + nested keys deliberately reordered
      root: { props: { title: 'Open roles' }, component: 'JobsBoard' } as UIPlan['root'],
      meta: { seed: 'seed-1', dataVersion: 'v42', intent: 'jobs-board' },
      catalogVersion: '1.0.0',
      catalogId: 'kit-html',
    };
    const a = emitBundle(planA, bareKit);
    const b = emitBundle(planB, bareKit);
    if ('text' in a && 'text' in b) expect(a.text).toBe(b.text);
  });

  it('the day-0 fallback neutralises a </script> injection in plan DATA (stays inert)', () => {
    const bareKit: RenderKit = { id: 'kit', version: '0' };
    // A hostile-looking string in plan data must NOT be able to close the inert <script> early and
    // smuggle live markup. It is inlined as escaped JSON data, never as executable code.
    const hostile: UIPlan = {
      catalogId: 'kit-html',
      catalogVersion: '1.0.0',
      root: { component: 'X', props: { title: '</script><img src=x onerror=alert(1)>' } },
    };
    const bundle = emitBundle(hostile, bareKit);
    if ('text' in bundle) {
      // The raw </script> sequence does not appear — it is escaped to </script> in the data.
      expect(bundle.text).not.toContain('</script><img');
      expect(bundle.text).toContain('\\u003c/script');
      expect(isSelfContained(bundle.text)).toBe(true);
      expect(bundle.text).not.toContain('<iframe');
    }
  });
});
