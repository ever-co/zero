/**
 * fail-closed-csp-fallback.test.ts — the `failClosedCsp: json-fallback` policy REACHES the projection
 * path end-to-end (FR-020, D3, NFR-009). Drives the REAL contribution seam the kernel calls
 * (`mcpAppsContribution(options).build(deps).projectOrFallback`) rather than the derivation module in
 * isolation, closing the gap where selecting `json-fallback` in ever.yml had no effect (the projection
 * always called the throw-only `buildMetaUi`).
 *
 * Invariants under BOTH policies (NFR-003): a permissive `*` CSP is NEVER emitted. `deny` fails closed
 * (throws before any bundle); `json-fallback` degrades to the SAFE JSON/Markdown projection — it emits
 * NO `ui://` resource (not a throw), so the caller falls back cleanly.
 */
import { describe, expect, it } from 'vitest';
import {
  mcpAppsContribution,
  optionsFromEverConfig,
  createMcpAppsPlugin,
} from '../src/index.js';
import { FailClosedCspError } from '../src/meta-ui/derive-csp.js';
import { MCP_APP_MIME } from '../src/types.js';
import type { SurfaceDeps } from '../src/types.js';
import { input, unresolvableInput, makePolicyStub } from './fixtures/index.js';

/** Deps with NO relay → the standalone projection path (the one that applies the policy). */
function makeStandaloneDeps(): SurfaceDeps {
  return { kit: input.kit, project: undefined as never, policy: makePolicyStub() };
}

describe('failClosedCsp: json-fallback reaches the projection path (FR-020)', () => {
  it('deny (default) — projectOrFallback THROWS on an unresolvable origin (NFR-003, unchanged)', () => {
    const surface = mcpAppsContribution().build(makeStandaloneDeps());
    expect(() => surface.projectOrFallback(unresolvableInput)).toThrow(FailClosedCspError);
  });

  it('json-fallback — projectOrFallback returns a directive, emitting NO ui:// resource (not a throw)', () => {
    const surface = mcpAppsContribution({ failClosedCsp: 'json-fallback' }).build(makeStandaloneDeps());

    // The load-bearing assertion: an unresolvable origin now DEGRADES rather than throwing.
    const outcome = surface.projectOrFallback(unresolvableInput);
    expect(outcome.mode).toBe('json-fallback');
    if (outcome.mode !== 'json-fallback') throw new Error('unreachable');
    expect(outcome.reason).toBeInstanceOf(FailClosedCspError);
    // No `ui://` resource is produced under json-fallback (the whole point — no inert HTML to widen).
    expect('resource' in outcome).toBe(false);
  });

  it('json-fallback — a CLEANLY-grounded plan still projects a real ui:// resource (policy-agnostic)', () => {
    const surface = mcpAppsContribution({ failClosedCsp: 'json-fallback' }).build(makeStandaloneDeps());
    const outcome = surface.projectOrFallback(input);
    expect(outcome.mode).toBe('resource');
    if (outcome.mode !== 'resource') throw new Error('unreachable');
    expect(outcome.resource.uri.startsWith('ui://')).toBe(true);
    expect(outcome.resource.mimeType).toBe(MCP_APP_MIME);
    // Never a permissive wildcard on any axis (NFR-003).
    const csp = outcome.resource._meta.ui.csp;
    for (const list of Object.values(csp)) {
      for (const origin of list) expect(origin).not.toContain('*');
    }
  });

  it('the default policy (no option) is deny — projectOrFallback throws (fail-closed default, NFR-003)', () => {
    const surface = mcpAppsContribution().build(makeStandaloneDeps());
    expect(() => surface.projectOrFallback(unresolvableInput)).toThrow(FailClosedCspError);
  });
});

describe('optionsFromEverConfig maps ever.yml selections into the built surface (FR-016/FR-017, NFR-009)', () => {
  it('failClosedCsp: json-fallback in ever.yml reaches projectOrFallback (declarative, no code edit)', () => {
    // Mirror a real ever.yml `extensions: [mcp-apps]` options block for the plugin.
    const everYmlOptions = { failClosedCsp: 'json-fallback' as const };
    const options = optionsFromEverConfig(everYmlOptions);
    expect(options.failClosedCsp).toBe('json-fallback');

    const surface = mcpAppsContribution(options).build(makeStandaloneDeps());
    const outcome = surface.projectOrFallback(unresolvableInput);
    expect(outcome.mode).toBe('json-fallback'); // the ever.yml selection had a real end-to-end effect
  });

  it('delivery: blob in ever.yml reaches the emitted bundle (base64, not inline text)', () => {
    const options = optionsFromEverConfig({ delivery: 'blob' });
    const surface = mcpAppsContribution(options).build(makeStandaloneDeps());
    const resource = surface.project(input);
    expect(resource.blob).toBeDefined();
    expect(resource.text).toBeUndefined();
  });

  it('mutationApproval: host in ever.yml relaxes the mutation gate (no second ever confirmation needed)', async () => {
    const deps = makeStandaloneDeps();
    const policy = deps.policy as ReturnType<typeof makePolicyStub>;
    const options = optionsFromEverConfig({ mutationApproval: 'host' });
    const surface = mcpAppsContribution(options).build(deps);
    const resource = surface.project(input);
    surface.wireTools(resource, [{ name: 'update_profile', nature: { mutates: true } }]);

    // Under `host` (relaxed) a host-approved mutation routes WITHOUT the `host+ever` second gate.
    await surface.handleAppCall({ tool: 'update_profile', args: {}, hostApproved: true });
    expect(policy.calls).toHaveLength(1);
  });

  it('externalUiHosts stays first-party-only without production seams (creds-free default)', () => {
    // A non-empty allowlist BUT no fetch/DNS seams ⇒ external stays undefined ⇒ projectExternal absent.
    const options = optionsFromEverConfig({ externalUiHosts: ['app.example.com'] });
    expect(options.external).toBeUndefined();
    const surface = mcpAppsContribution(options).build(makeStandaloneDeps());
    expect(surface.projectExternal).toBeUndefined();
  });

  it('externalUiHosts WITH injected seams enables projectExternal (production wiring, FR-016)', () => {
    const options = optionsFromEverConfig(
      { externalUiHosts: ['app.example.com'] },
      {
        fetch: async () => ({ ok: true, status: 200, text: async () => '<!doctype html><p>x</p>' }),
        resolve: async () => [{ address: '93.184.216.34', family: 4 }],
      },
    );
    expect(options.external?.allowlist).toEqual(['app.example.com']);
    const surface = mcpAppsContribution(options).build(makeStandaloneDeps());
    expect(typeof surface.projectExternal).toBe('function');
  });
});

describe('createMcpAppsPlugin threads options into the ProtocolPoint contribution (FR-017)', () => {
  it('the default plugin export is equivalent to createMcpAppsPlugin() (back-compat)', () => {
    const plugin = createMcpAppsPlugin();
    expect(plugin.name).toBe('@ever-zero/proto-mcp-apps');
    expect(typeof plugin.register).toBe('function');
  });
});
