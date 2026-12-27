/**
 * contribution-e2e.test.ts — end-to-end against the contract surface (quickstart §1–§9).
 * Exercises McpAppsContribution.build(deps) -> McpAppsSurface { project, wireTools, handleAppCall }
 * against the SEP-1865 constants. FR-001..FR-011.
 */
import { describe, expect, it } from 'vitest';
import { mcpAppsContribution } from '../src/contribution.js';
import { MCP_APP_MIME } from '../src/types.js';
import type { SurfaceDeps } from '../src/types.js';
import {
  clipboardInput,
  input,
  makePolicyStub,
  modelOnlyTool,
  mutateTool,
  readTool,
} from './fixtures/index.js';

function makeDeps(): SurfaceDeps & { policy: ReturnType<typeof makePolicyStub> } {
  const policy = makePolicyStub();
  // No relay injected → the surface uses the standalone projectMcpApp path.
  return { kit: input.kit, project: undefined as never, policy };
}

describe('McpAppsContribution end-to-end', () => {
  it('project() returns a conformant UiResource (FR-001, FR-002, FR-004)', () => {
    const surface = mcpAppsContribution().build(makeDeps());
    const resource = surface.project(input);

    expect(resource.uri.startsWith('ui://')).toBe(true);
    expect(resource.mimeType).toBe(MCP_APP_MIME);
    expect(resource.text ?? resource.blob).toBeDefined();
    expect(resource._meta.ui.csp.connectDomains).toEqual(['api.acme.test', 'data.acme.test']);
    expect(resource._meta.ui.csp.resourceDomains).toEqual(['img.acme.test']);
    expect(resource._meta.ui.permissions).toEqual([]); // empty unless declared
  });

  it('project() reflects declared permissions (FR-006)', () => {
    const surface = mcpAppsContribution().build(makeDeps());
    const resource = surface.project(clipboardInput);
    expect(resource._meta.ui.permissions).toEqual(['clipboard-write']);
  });

  it('wireTools() returns conformant ToolUiWiring[] with the visibility policy (FR-007, FR-008)', () => {
    const surface = mcpAppsContribution().build(makeDeps());
    const resource = surface.project(input);
    const wirings = surface.wireTools(resource, [readTool, mutateTool, modelOnlyTool]);

    expect(wirings.map((w) => w.visibility)).toEqual([
      ['model', 'app'],
      ['model', 'app'],
      ['model'],
    ]);
    expect(JSON.stringify(wirings)).not.toContain('ui/resourceUri'); // never the deprecated form
  });

  it('handleAppCall() routes an app-callable tool through deps.policy (FR-011)', async () => {
    const deps = makeDeps();
    const surface = mcpAppsContribution().build(deps);
    const resource = surface.project(input);
    surface.wireTools(resource, [readTool, mutateTool, modelOnlyTool]); // populates visibility + nature

    // `update_profile` MUTATES; under the default `host+ever` policy it needs BOTH host AND Ever Zero
    // confirmation (FR-024). With both present it is admitted and routes through the grounding gate.
    await surface.handleAppCall({
      tool: 'update_profile',
      args: {},
      hostApproved: true,
      everApproved: true,
    });
    expect(deps.policy.calls).toHaveLength(1);
    expect(deps.policy.calls[0]).toMatchObject({ tool: 'update_profile' });
  });

  it('handleAppCall() applies the default host+ever second gate to a mutation (FR-024)', async () => {
    const deps = makeDeps();
    const surface = mcpAppsContribution().build(deps);
    const resource = surface.project(input);
    surface.wireTools(resource, [readTool, mutateTool, modelOnlyTool]);

    // host-approved but NOT ever-approved: the mutation is rejected by the second gate, never routed.
    await expect(
      surface.handleAppCall({ tool: 'update_profile', args: {}, hostApproved: true }),
    ).rejects.toThrow(/host\+ever/);
    expect(deps.policy.calls).toHaveLength(0);

    // a READ tool is unaffected by the mutation gate — it routes straight through (FR-011).
    await surface.handleAppCall({ tool: 'list_jobs', args: {}, hostApproved: false });
    expect(deps.policy.calls).toHaveLength(1);
    expect(deps.policy.calls[0]).toMatchObject({ tool: 'list_jobs' });
  });

  it('handleAppCall() rejects a model-only tool at the boundary (FR-008)', async () => {
    const deps = makeDeps();
    const surface = mcpAppsContribution().build(deps);
    const resource = surface.project(input);
    surface.wireTools(resource, [readTool, mutateTool, modelOnlyTool]);

    await expect(
      surface.handleAppCall({ tool: 'internal_reindex', args: {}, hostApproved: true }),
    ).rejects.toThrow();
    expect(deps.policy.calls).toHaveLength(0);
  });

  it('uses the injected projector relay as the fourth target when provided (NFR-004)', () => {
    const policy = makePolicyStub();
    let relayCalls = 0;
    const surface = mcpAppsContribution().build({
      kit: input.kit,
      project: (i) => {
        relayCalls++;
        return {
          uri: 'ui://relay/1',
          mimeType: MCP_APP_MIME,
          text: '<!doctype html>',
          _meta: {
            ui: {
              csp: { connectDomains: [], resourceDomains: [], frameDomains: [], baseUriDomains: [] },
              permissions: [],
            },
          },
        };
      },
      policy,
    });
    const resource = surface.project(input);
    expect(relayCalls).toBe(1); // one plan, four projections — behind the relay (no duplicate planner)
    expect(resource.uri).toBe('ui://relay/1');
  });
});
