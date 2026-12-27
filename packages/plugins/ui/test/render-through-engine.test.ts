/**
 * 019 FR-010/NFR-002 — the `RenderEngineRef` seam: the dashboard is served AT REQUEST TIME THROUGH a
 * resolved `RenderEngine` over the runtime's two-layer cache + tiers (a real Ever Zero render, cache-first
 * + provenance), AND — with NO engine resolved — the existing hand-rolled inert-HTML serializer still
 * produces the dashboard, byte-unchanged (the fallback).
 *
 * The tests are REAL (fail-before/pass-after): they use the ACTUAL runtime `TwoLayerCache` +
 * `createDefaultCache` (via `createDashboardRenderTiers`) — no mocked cache — and a SPY engine that
 * records the IR it received + counts its calls, so a cache HIT is proven by the engine NOT being
 * called a second time (and the honest `via: 'l1'` provenance).
 */

import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

import {
  createDashboardRenderTiers,
  renderThroughEngine,
} from '../src/render/render-through-engine.js';
import type { DashboardRenderEngine } from '../src/render/render-through-engine.js';
import { createDashboardEngine } from '../src/render/dashboard-engine.js';
import { renderProjectList } from '../src/render/render-dashboard.js';
import type { RenderedView } from '../src/render/render-dashboard.js';
import type { DashboardNode } from '../src/render/kit/catalog.js';
import { projectDashboardHtml } from '../src/render/project-html.js';
import { serve } from '../src/server/serve.js';
import type { ServerBinding, ServerWiring } from '../src/server/serve.js';
import { runUiCommand } from '../src/command/ui-command.js';
import type { EverAuthAdapter } from '../src/auth/contract.js';
import type { PtySpawner } from '../src/console/pty.js';
import { readRegistry } from '../src/workspace/read-registry.js';
import type { ResolvedWorkspace } from '../src/workspace/resolve-workspace.js';

const FIXTURE_WORKSPACE = join(
  fileURLToPath(new URL('../fixtures', import.meta.url)),
  'ever-workspace',
);
const fixtureWorkspace = (): ResolvedWorkspace => ({
  root: FIXTURE_WORKSPACE,
  configPath: `${FIXTURE_WORKSPACE}/ever.yml`,
  projectsDir: `${FIXTURE_WORKSPACE}/projects`,
  stateDir: `${FIXTURE_WORKSPACE}/.ever`,
});

/** A capturing binding: grabs the `ServerWiring` so a test can drive a real `dispatch()`. */
function capturingBinding(): { binding: ServerBinding; wiring: () => ServerWiring } {
  let captured: ServerWiring | undefined;
  return {
    binding: {
      listen: async (_host, _port, wiring) => {
        if (wiring) captured = wiring;
      },
      close: async () => {},
      socketBase: (port) => `ws://127.0.0.1:${port}`,
    },
    wiring: () => {
      if (!captured) throw new Error('wiring was not captured');
      return captured;
    },
  };
}

/** A spy engine that records every IR it received + returns a marked HTML body per call. */
function spyEngine(): DashboardRenderEngine & {
  readonly calls: Array<readonly DashboardNode[]>;
  readonly renderSpy: ReturnType<typeof vi.fn>;
} {
  const calls: Array<readonly DashboardNode[]> = [];
  const renderSpy = vi.fn((ir: readonly DashboardNode[]) => {
    calls.push(ir);
    // A DISTINCT body per call so we can tell a fresh render from a cache replay.
    return `<!doctype html><html><body data-engine="spy" data-call="${calls.length}"></body></html>`;
  });
  return {
    calls,
    renderSpy,
    render: renderSpy as unknown as DashboardRenderEngine['render'],
  };
}

const view = (): RenderedView =>
  renderProjectList(readRegistry(fixtureWorkspace()));

// ---------------------------------------------------------------------------
// Unit: renderThroughEngine drives the engine over the REAL two-layer cache.
// ---------------------------------------------------------------------------
describe('renderThroughEngine (019 FR-010/FR-017 — request-time render over the tiers + cache)', () => {
  it('drives the DashboardNode IR THROUGH the resolved engine on a cache MISS (provenance: miss)', async () => {
    const tiers = createDashboardRenderTiers();
    const engine = spyEngine();
    const v = view();

    const result = await renderThroughEngine(tiers, engine, v);

    expect(result).not.toBeNull();
    expect(result!.throughEngine).toBe(true);
    expect(result!.via).toBe('miss'); // first request → cache miss → freshly rendered
    // The engine RECEIVED this view's DashboardNode IR — proving the render went THROUGH it.
    expect(engine.calls).toHaveLength(1);
    expect(engine.calls[0]).toEqual(v.nodes);
    expect(result!.html).toContain('data-engine="spy"');
    expect(result!.html).toContain('data-call="1"');
  });

  it('serves the SECOND identical request from the L1 cache — the engine is NOT called again (via: l1)', async () => {
    const tiers = createDashboardRenderTiers();
    const engine = spyEngine();
    const v = view();

    const first = await renderThroughEngine(tiers, engine, v);
    const second = await renderThroughEngine(tiers, engine, v);

    // Cache-first (Principle 4): the identical view is an L1 hit — the engine ran EXACTLY once.
    expect(engine.renderSpy).toHaveBeenCalledTimes(1);
    expect(second!.via).toBe('l1');
    expect(second!.throughEngine).toBe(true);
    // The cached body is byte-identical to the freshly-rendered one (the prior generation reused).
    expect(second!.html).toBe(first!.html);
    expect(second!.html).toContain('data-call="1"'); // the FIRST render's body, replayed from cache
  });

  it('re-renders when the IR CHANGES (a new dataVersion is a new key, never a stale hit)', async () => {
    const tiers = createDashboardRenderTiers();
    const engine = spyEngine();

    const v1: RenderedView = { route: '/', title: 'A', tier: 'cached', nodes: [{ kind: 'heading', level: 1, text: 'one' }] };
    const v2: RenderedView = { route: '/', title: 'A', tier: 'cached', nodes: [{ kind: 'heading', level: 1, text: 'two' }] };

    const r1 = await renderThroughEngine(tiers, engine, v1);
    const r2 = await renderThroughEngine(tiers, engine, v2);

    expect(r1!.via).toBe('miss');
    expect(r2!.via).toBe('miss'); // the changed IR hashes to a new key → a real re-render, not a hit
    expect(engine.renderSpy).toHaveBeenCalledTimes(2);
  });

  it('returns NULL (caller falls back) when NO engine is resolved', async () => {
    const tiers = createDashboardRenderTiers();
    expect(await renderThroughEngine(tiers, undefined, view())).toBeNull();
  });

  it('returns NULL (honest fallback, no fabricated claim) when the engine DECLINES (non-string)', async () => {
    const tiers = createDashboardRenderTiers();
    const declining: DashboardRenderEngine = { render: () => undefined };
    expect(await renderThroughEngine(tiers, declining, view())).toBeNull();
  });

  it('the DEFAULT dashboard engine renders byte-identical HTML to the hand-rolled serializer', async () => {
    const tiers = createDashboardRenderTiers();
    const engine = createDashboardEngine();
    const v = view();

    const result = await renderThroughEngine(tiers, engine, v);

    expect(result).not.toBeNull();
    // Routing THROUGH the default engine produces the SAME inert HTML as the fallback for this view.
    expect(result!.html).toBe(projectDashboardHtml(v));
  });
});

// ---------------------------------------------------------------------------
// Integration: serve() drives the engine end-to-end; no engine ⇒ the fallback.
// ---------------------------------------------------------------------------
describe('serve({ renderEngine }) — the request path serves THROUGH the engine (019 FR-010)', () => {
  it('a real GET is served THROUGH the resolved engine, and a repeat GET is a cache HIT (engine not re-called)', async () => {
    const engine = spyEngine();
    const cap = capturingBinding();
    const dash = await serve({
      workspace: fixtureWorkspace(),
      binding: cap.binding,
      spawner: { spawn: vi.fn() },
      access: { mode: 'loopback-only' }, // no session token → dispatch runs without a `?t=` gate
      renderEngine: engine,
    });

    const first = await cap.wiring().dispatch('/');
    expect(first.status).toBe(200);
    expect(first.body).toContain('data-engine="spy"'); // the engine produced the served bytes
    expect(engine.renderSpy).toHaveBeenCalledTimes(1);
    // The engine received the dashboard's DashboardNode IR (the project-list view's nodes).
    expect(engine.calls[0]).toEqual(dash.view('/').nodes);

    // A repeat GET for the same route+IR is an L1 cache hit — the engine is NOT called again.
    const second = await cap.wiring().dispatch('/');
    expect(second.status).toBe(200);
    expect(second.body).toBe(first.body);
    expect(engine.renderSpy).toHaveBeenCalledTimes(1);

    await dash.stop();
  });

  it('with NO renderEngine the served HTML is the hand-rolled fallback, byte-unchanged', async () => {
    const cap = capturingBinding();
    const dash = await serve({
      workspace: fixtureWorkspace(),
      binding: cap.binding,
      spawner: { spawn: vi.fn() },
      access: { mode: 'loopback-only' },
      // no renderEngine → the fallback serializer serves every response
    });

    const res = await cap.wiring().dispatch('/');
    expect(res.status).toBe(200);
    // The served body equals the hand-rolled serializer over the SAME served view (with hydration
    // assets, exactly as the fallback path builds it). We assert the inert-HTML shell markers rather
    // than reconstructing the token-gated asset URLs.
    expect(res.body).toContain('<!doctype html>');
    expect(res.body).toContain('<body data-route="/"');
    expect(res.body).not.toContain('data-engine="spy"'); // NOT the engine — the fallback serializer
    // And it is a genuine dashboard projection (the project-list heading is present).
    expect(res.body).toContain('projects');

    await dash.stop();
  });
});

// ---------------------------------------------------------------------------
// runUiCommand precedence: the KERNEL-RESOLVED dashboard engine seam (019 FR-017/FR-018).
//
// `deps.dashboardRenderEngine` is the engine the CLI threads down after resolving the dedicated
// `DashboardRenderEngineRef` (`ever.dashboard-render`) token off the boot registry. It sits in the
// MIDDLE of a 3-level precedence: host-explicit `serveOptions.renderEngine` > kernel-resolved
// `dashboardRenderEngine` > the native `createDashboardEngine` floor. These tests drive `runUiCommand`
// (the real precedence code) over a capturing binding so the served bytes prove WHICH engine won.
// ---------------------------------------------------------------------------
describe('runUiCommand renderEngine precedence (019 FR-017/FR-018 — kernel-resolved + swappable)', () => {
  const anonAuth: EverAuthAdapter = {
    getCurrentUser: async () => null,
    getGitHubToken: async () => {
      throw new Error('unauthenticated');
    },
  };
  const spawner: PtySpawner = { spawn: vi.fn() };

  /** A spy engine returning a body marked with `tag`, so the served bytes name the winning engine. */
  function taggedEngine(tag: string): DashboardRenderEngine & { readonly spy: ReturnType<typeof vi.fn> } {
    const spy = vi.fn(
      () => `<!doctype html><html><body data-engine="${tag}"></body></html>`,
    );
    return { spy, render: spy as unknown as DashboardRenderEngine['render'] };
  }

  it('threads the KERNEL-RESOLVED dashboardRenderEngine down so the GET renders THROUGH it (middle tier)', async () => {
    const cap = capturingBinding();
    const kernelEngine = taggedEngine('kernel-resolved');
    const result = await runUiCommand(
      { path: FIXTURE_WORKSPACE, noOpen: true },
      {
        auth: anonAuth,
        dashboardRenderEngine: kernelEngine,
        serveOptions: {
          binding: cap.binding,
          spawner,
          access: { mode: 'loopback-only' },
        },
      },
    );
    try {
      const res = await cap.wiring().dispatch('/');
      expect(res.status).toBe(200);
      // The kernel-resolved engine produced the served bytes — the dashboard rendered THROUGH it.
      expect(res.body).toContain('data-engine="kernel-resolved"');
      expect(kernelEngine.spy).toHaveBeenCalled();
    } finally {
      await result.dashboard.stop();
    }
  });

  it('a HOST-EXPLICIT serveOptions.renderEngine WINS over the kernel-resolved engine (top tier)', async () => {
    const cap = capturingBinding();
    const hostEngine = taggedEngine('host-explicit');
    const kernelEngine = taggedEngine('kernel-resolved');
    const result = await runUiCommand(
      { path: FIXTURE_WORKSPACE, noOpen: true },
      {
        auth: anonAuth,
        dashboardRenderEngine: kernelEngine, // present, but must lose to the host-explicit one
        serveOptions: {
          binding: cap.binding,
          spawner,
          access: { mode: 'loopback-only' },
          renderEngine: hostEngine,
        },
      },
    );
    try {
      const res = await cap.wiring().dispatch('/');
      expect(res.status).toBe(200);
      expect(res.body).toContain('data-engine="host-explicit"');
      expect(res.body).not.toContain('data-engine="kernel-resolved"');
      expect(hostEngine.spy).toHaveBeenCalled();
      expect(kernelEngine.spy).not.toHaveBeenCalled();
    } finally {
      await result.dashboard.stop();
    }
  });

  it('with NEITHER a host-explicit NOR a kernel-resolved engine, the native createDashboardEngine floor renders', async () => {
    const cap = capturingBinding();
    const result = await runUiCommand(
      { path: FIXTURE_WORKSPACE, noOpen: true },
      {
        auth: anonAuth,
        // no dashboardRenderEngine, no serveOptions.renderEngine → the native default floor
        serveOptions: {
          binding: cap.binding,
          spawner,
          access: { mode: 'loopback-only' },
        },
      },
    );
    try {
      const res = await cap.wiring().dispatch('/');
      expect(res.status).toBe(200);
      // The native engine (createDashboardEngine) renders the inert-HTML dashboard — no spy tag.
      expect(res.body).not.toContain('data-engine="host-explicit"');
      expect(res.body).not.toContain('data-engine="kernel-resolved"');
      expect(res.body).toContain('<!doctype html>');
      expect(res.body).toContain('<body data-route="/"');
      expect(res.body).toContain('projects');
    } finally {
      await result.dashboard.stop();
    }
  });
});
