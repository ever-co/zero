/**
 * contribution.test.ts — registers as a ProtocolPoint contribution; additive (acceptance #7/#12).
 * FR-009, FR-010, quickstart §1/§9.
 */
import { describe, expect, it } from 'vitest';
import { ProtocolPoint } from '@ever-zero/plugin';
import plugin, { mcpAppsContribution, SURFACE_ID } from '../src/index.js';
import { input, makePolicyStub, readTool } from './fixtures/index.js';

describe('the @ever-zero/proto-mcp-apps ProtocolPoint contribution', () => {
  it('has the stable id "mcp-apps" (FR-009)', () => {
    expect(mcpAppsContribution().id).toBe('mcp-apps');
    expect(SURFACE_ID).toBe('mcp-apps');
  });

  it('builds a surface exposing project / wireTools / handleAppCall (FR-009)', () => {
    const surface = mcpAppsContribution().build({
      kit: input.kit,
      project: (i) => {
        // exercise the standalone projection through the relay seam
        return {
          uri: 'ui://x/1',
          mimeType: 'text/html;profile=mcp-app',
          text: '<!doctype html>',
          _meta: { ui: { csp: { connectDomains: [], resourceDomains: [], frameDomains: [], baseUriDomains: [] }, permissions: [] } },
        } satisfies ReturnType<typeof surface.project> as never;
      },
      policy: makePolicyStub(),
    });
    expect(typeof surface.project).toBe('function');
    expect(typeof surface.wireTools).toBe('function');
    expect(typeof surface.handleAppCall).toBe('function');
  });

  it('accumulates as a contribution beside the other surfaces — does not replace them (FR-010)', () => {
    // Simulate the kernel registry accumulation: many ProtocolPoint contributions coexist.
    const ids = ['mcp', 'rest', 'llms-txt'];
    const reg = {
      get(_point: typeof ProtocolPoint) {
        return {
          add(c: { id?: string }) {
            if (c.id) ids.push(c.id);
          },
        };
      },
    };
    plugin.register?.(reg as never);
    expect(ids).toEqual(expect.arrayContaining(['mcp', 'rest', 'llms-txt', 'mcp-apps']));
  });

  it('registers on ProtocolPoint without editing the core (FR-009)', () => {
    let registeredPoint: unknown;
    const reg = {
      get(point: unknown) {
        registeredPoint = point;
        return { add() {} };
      },
    };
    plugin.register?.(reg as never);
    expect(registeredPoint).toBe(ProtocolPoint);
  });

  it('wireTools is additive — wires existing tools, defines none (FR-010)', () => {
    const surface = mcpAppsContribution().build({
      kit: input.kit,
      project: undefined as never, // force the standalone path
      policy: makePolicyStub(),
    });
    const resource = surface.project(input);
    const wirings = surface.wireTools(resource, [readTool]);
    expect(wirings).toHaveLength(1);
    expect(wirings[0]?.resourceUri).toBe(resource.uri);
  });

  it('projectExternal is ABSENT by default — external-URL is opt-in (governance, additive)', () => {
    const surface = mcpAppsContribution().build({
      kit: input.kit,
      project: undefined as never,
      policy: makePolicyStub(),
    });
    // No external deps injected ⇒ the surface offers only the inline projection (today's behaviour).
    expect(surface.projectExternal).toBeUndefined();
  });

  it('projectExternal is PRESENT + fetches+sanitises when external deps are injected (governance)', async () => {
    const surface = mcpAppsContribution({
      external: {
        allowlist: ['.example.com'],
        fetch: async () => ({ status: 200, text: async () => '<main>ext</main>' }),
        resolve: async () => [{ address: '93.184.216.34', family: 4 }],
      },
    }).build({
      kit: input.kit,
      project: undefined as never,
      policy: makePolicyStub(),
    });
    expect(typeof surface.projectExternal).toBe('function');
    const res = await surface.projectExternal!({
      ...input,
      plan: { ...input.plan, meta: { ...input.plan.meta, externalUrl: 'https://cdn.example.com/a' } },
    });
    expect(res.uri.startsWith('ui://')).toBe(true);
    expect(res.text).toContain('<main>ext</main>');
    expect(res.text).not.toContain('<iframe');
  });
});
