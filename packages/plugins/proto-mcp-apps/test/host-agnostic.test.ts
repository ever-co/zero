/**
 * host-agnostic.test.ts — same plan, two hosts, same bundle + _meta (NFR-007, edge case).
 */
import { describe, expect, it } from 'vitest';
import { projectMcpApp } from '../src/project-ui-resource.js';
import { input } from './fixtures/index.js';

describe('host-agnostic bundle (NFR-007)', () => {
  it('two hosts with different sandbox defaults get the SAME bundle + _meta', () => {
    // The projection is host-agnostic: there is no host parameter. Both "hosts" call the same
    // function with the same input and MUST receive identical output (per-host sandbox/
    // Permissions-Policy is the host's job, not baked into the bundle).
    const claude = projectMcpApp(input);
    const chatgpt = projectMcpApp(input);
    expect(claude.text).toBe(chatgpt.text);
    expect(JSON.stringify(claude._meta)).toBe(JSON.stringify(chatgpt._meta));
  });

  it('bakes in no host-specific sandbox/Permissions-Policy/display-mode (NFR-007)', () => {
    const resource = projectMcpApp(input);
    const html = (resource.text ?? '').toLowerCase();
    expect(html).not.toContain('permissions-policy');
    expect(html).not.toContain('skybridge'); // a ChatGPT-specific assumption
    expect(html).not.toContain('sandbox=');
  });
});
