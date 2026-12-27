/**
 * no-iframe-audit.test.ts — same-trust-boundary / no-iframe audit (FR-015, NFR-001, Principle 6).
 * Nothing in the plugin opens an iframe into an Ever Zero-controlled surface; the human projection is
 * byte-unchanged with the plugin installed vs. not. §9.4 *Scope*.
 */
import { describe, expect, it } from 'vitest';
import { projectMcpApp } from '../src/project-ui-resource.js';
import { groundedPlan, input, kit } from './fixtures/index.js';

describe('no-iframe audit (Principle 6 scoped)', () => {
  it('no projection output (text or blob) contains an iframe (FR-015)', () => {
    const text = projectMcpApp(input, { delivery: 'text' });
    const blob = projectMcpApp(input, { delivery: 'blob' });
    expect(text.text).not.toContain('<iframe');
    const decoded = Buffer.from(blob.blob ?? '', 'base64').toString('utf8');
    expect(decoded).not.toContain('<iframe');
  });

  it('the human projection is byte-identical with vs. without the plugin acting (acceptance #9)', () => {
    const withoutPlugin = kit.renderInertHtml?.(groundedPlan);
    // Use the plugin: project the agent surface for the same plan.
    projectMcpApp(input);
    const withPlugin = kit.renderInertHtml?.(groundedPlan);
    expect(withPlugin).toBe(withoutPlugin); // the agent projection is a DISTINCT target
  });

  it('the bundle is inert — its only live surface is the ui/* bridge boot marker', () => {
    const resource = projectMcpApp(input);
    const html = resource.text ?? '';
    expect(html).not.toContain('<iframe');
    // No inline executable <script> body (the kit lowering emits only inert markup here).
    expect(/<script(?![^>]*type=["']application\/json["'])[^>]*>[^<]/i.test(html)).toBe(false);
  });
});
