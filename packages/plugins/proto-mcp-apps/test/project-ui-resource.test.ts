/**
 * project-ui-resource.test.ts — the `ui://` scheme + mimeType + same-plan source (acceptance #1).
 * FR-001, FR-002, FR-003, quickstart §2.
 */
import { describe, expect, it } from 'vitest';
import { projectMcpApp } from '../src/project-ui-resource.js';
import { MCP_APP_MIME } from '../src/types.js';
import { input } from './fixtures/index.js';

describe('projectMcpApp — the fourth projection', () => {
  it('emits a ui:// resource with the exact MVP mimeType (acceptance #1, FR-002)', () => {
    const resource = projectMcpApp(input);
    expect(resource.uri.startsWith('ui://')).toBe(true);
    expect(resource.mimeType).toBe(MCP_APP_MIME);
    expect(resource.mimeType).toBe('text/html;profile=mcp-app');
  });

  it('carries the HTML in exactly one of text|blob (FR-002)', () => {
    const resource = projectMcpApp(input);
    const hasText = typeof resource.text === 'string';
    const hasBlob = typeof resource.blob === 'string';
    expect(hasText || hasBlob).toBe(true);
    expect(hasText && hasBlob).toBe(false); // exactly one
  });

  it('supports base64 blob delivery (FR-002)', () => {
    const resource = projectMcpApp(input, { delivery: 'blob' });
    expect(typeof resource.blob).toBe('string');
    expect(resource.text).toBeUndefined();
  });

  it('attaches a _meta.ui block (FR-004)', () => {
    const resource = projectMcpApp(input);
    expect(resource._meta.ui).toBeDefined();
    expect(resource._meta.ui.csp).toBeDefined();
    expect(Array.isArray(resource._meta.ui.permissions)).toBe(true);
  });

  it('is produced from the same plan — no re-authored artifact (FR-001)', () => {
    // The bundle reflects the injected plan's intent (the kit lowering uses plan.meta.intent).
    const resource = projectMcpApp(input);
    expect(resource.text).toContain('jobs-board');
  });
});
