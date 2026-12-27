/**
 * no-iframe.test.ts — human projection unchanged + no iframe in Ever Zero output (acceptance #9).
 * FR-015, NFR-001, quickstart §6. Principle 6 *scoped*.
 */
import { describe, expect, it } from 'vitest';
import { projectMcpApp } from '../src/project-ui-resource.js';
import {
  assertNoIframe,
  containsIframe,
  IframeInControlledSurfaceError,
} from '../src/no-iframe-guard.js';
import { input, kit, groundedPlan } from './fixtures/index.js';

describe('no-iframe scoping (Principle 6)', () => {
  it('the emitted ui:// bundle contains no <iframe (FR-015)', () => {
    const resource = projectMcpApp(input);
    expect(resource.text).toBeDefined();
    expect(containsIframe(resource.text ?? '')).toBe(false);
  });

  it('the human projection of the SAME plan has no iframe (acceptance #9)', () => {
    // The human path is the kit's inert HTML lowering of the same plan.
    const humanHtml = kit.renderInertHtml?.(groundedPlan) ?? '';
    expect(humanHtml).not.toContain('<iframe');
  });

  it('the guard throws if an iframe leaks into an Ever Zero-controlled surface (NFR-001)', () => {
    expect(() => assertNoIframe('<div><iframe src="evil"></iframe></div>')).toThrow(
      IframeInControlledSurfaceError,
    );
  });

  it('the human projection is byte-unchanged whether or not the plugin projected (acceptance #9)', () => {
    const before = kit.renderInertHtml?.(groundedPlan);
    projectMcpApp(input); // installing/using the plugin must not mutate the human path
    const after = kit.renderInertHtml?.(groundedPlan);
    expect(after).toBe(before);
  });
});
