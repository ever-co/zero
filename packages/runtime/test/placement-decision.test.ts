/**
 * Execution-placement decision (026-client-execution-tier, §58.2 / §9.4 / §12.1).
 *
 * Exercises the REAL `decide()` over the post-gate WHERE axis: server-edge default, the
 * server-sandbox microVM for heavy jobs, the governed client tier ONLY when opted-in +
 * profile-allowlisted + a Worker is detected, and the ladder that NEVER downgrades isolation
 * (FR-004/005/006/010/011/015/017). Every external (the client-runtime detector + the
 * PlacementEvent sink) is a fake — no browser, no sandbox vendor, no network.
 */

import { describe, it, expect, vi } from 'vitest';
import {
  decidePlacement,
  createPlacementDecider,
  resolveBoundary,
  requiredBoundary,
  classifyClientCaps,
  isPlacementRefusal,
  asGatePass,
  NO_CLIENT_RUNTIME,
  PLACEMENT_FLOOR,
  DEFAULT_ON_UNENFORCEABLE_TRUSTED_TYPES,
} from '../src/index.js';
import type {
  ClientRuntimeCapabilities,
  ClientRuntimeDetector,
  GatePass,
  PlacementEvent,
  PlacementProfile,
  PlacementRequest,
} from '../src/index.js';

const FULL_CAPS: ClientRuntimeCapabilities = {
  worker: true,
  webgpu: true,
  webllm: true,
  promptApi: true,
  trustedTypesEnforced: true,
};

function profile(over: Partial<PlacementProfile> = {}): PlacementProfile {
  return {
    name: 'strict',
    clientExecution: 'deny',
    allowedExecutionProfiles: [],
    placementFloor: PLACEMENT_FLOOR,
    ...over,
  };
}

function req(over: Partial<PlacementRequest> = {}): PlacementRequest {
  return {
    routeId: '/jobs',
    clientId: 'c1',
    optIn: { placement: 'server-edge', profile: 'strict' },
    ...over,
  };
}

const cleared: GatePass = asGatePass({ ir: { type: 'Page' } }, 'sandbox-worker');

describe('decide() — placement decision (026)', () => {
  it('defaults to server-edge with no opt-in (FR-004, acceptance #1)', () => {
    const d = decidePlacement(cleared, profile(), NO_CLIENT_RUNTIME, req());
    expect(d.placement).toBe('server-edge');
    expect(d.reason).toBe('default-server');
    expect(d.boundary).toBeUndefined();
    // the decision is constructed FROM the gate-cleared input (FR-001/002).
    expect(d.cleared).toBe(cleared);
  });

  it('routes a heavy server job to server-sandbox regardless of opt-in (FR-005, acceptance #2)', () => {
    const d = decidePlacement(
      cleared,
      profile({ clientExecution: 'allow-worker', allowedExecutionProfiles: ['sandbox-worker'] }),
      FULL_CAPS,
      req({ optIn: { placement: 'client', profile: 'strict' }, job: 'build-step' }),
    );
    expect(d.placement).toBe('server-sandbox');
    expect(d.reason).toBe('heavy-server-run');
  });

  it('selects the client tier when opted-in, allowlisted, and a Worker is detected (FR-006, acceptance #3)', () => {
    const detector: ClientRuntimeDetector = { detect: () => FULL_CAPS };
    const d = decidePlacement(
      cleared,
      profile({ clientExecution: 'allow-worker', allowedExecutionProfiles: ['sandbox-worker'] }),
      FULL_CAPS,
      req({ optIn: { placement: 'client', profile: 'strict' } }),
      { detector },
    );
    expect(d.placement).toBe('client');
    expect(d.boundary).toBe('worker');
    expect(d.reason).toBe('client-eligible');
  });

  it('refuses the client tier when the profile denies it, falling to server (FR-010, acceptance #6)', () => {
    const emit = vi.fn();
    const d = decidePlacement(
      cleared,
      profile({ clientExecution: 'deny' }),
      FULL_CAPS,
      req({ optIn: { placement: 'client', profile: 'strict' } }),
      { emit },
    );
    expect(d.placement).toBe('server-edge');
    expect(d.reason).toBe('denied-by-profile');
    // a refusal is emitted as 'placement-refused', resolving to server-edge (FR-012/016).
    expect(emit).toHaveBeenCalledTimes(1);
    const ev = emit.mock.calls[0]![0] as PlacementEvent;
    expect(ev.kind).toBe('placement-refused');
    expect(ev.resolvedTo).toBe('server-edge');
    expect(ev.routeId).toBe('/jobs');
  });

  it('refuses when the required execution profile is not allowlisted (FR-011, acceptance #7)', () => {
    const emit = vi.fn();
    const d = decidePlacement(
      asGatePass({}, 'isolated-vm'),
      profile({ clientExecution: 'allow-worker', allowedExecutionProfiles: ['sandbox-worker'] }),
      FULL_CAPS,
      req({ optIn: { placement: 'client', profile: 'strict' } }),
      { emit },
    );
    expect(d.placement).toBe('server-edge');
    expect(d.reason).toBe('profile-not-allowlisted');
    expect((emit.mock.calls[0]![0] as PlacementEvent).kind).toBe('placement-refused');
  });

  it('downgrades to server when no client runtime is detected (FR-006, acceptance #4)', () => {
    const emit = vi.fn();
    const noWorker: ClientRuntimeDetector = { detect: () => NO_CLIENT_RUNTIME };
    const d = decidePlacement(
      cleared,
      profile({ clientExecution: 'allow-worker', allowedExecutionProfiles: ['sandbox-worker'] }),
      NO_CLIENT_RUNTIME,
      req({ optIn: { placement: 'client', profile: 'strict' } }),
      { detector: noWorker, emit },
    );
    expect(d.placement).toBe('server-edge');
    expect(d.reason).toBe('no-runtime-detected');
    // a capability shortfall is a DOWNGRADE, not a refusal (FR-016).
    expect((emit.mock.calls[0]![0] as PlacementEvent).kind).toBe('placement-downgrade');
  });

  it('never silently downgrades isolation: quickjs required but unavailable → server, not a plain Worker (FR-015, edge case)', () => {
    // worker-quickjs is required; canInstantiateQuickJs needs a Worker — strip it.
    const workerless: ClientRuntimeCapabilities = { ...NO_CLIENT_RUNTIME, worker: false };
    const ladder = resolveBoundary('allow-worker-quickjs', workerless);
    expect(ladder.kind).toBe('fall-to-server');

    const emit = vi.fn();
    const detector: ClientRuntimeDetector = { detect: () => ({ ...FULL_CAPS }) };
    // Force the ladder branch by detecting a worker (eligible) but resolving quickjs against caps.
    // Here we drive the integrated path: profile requires quickjs, detector says worker present →
    // resolveBoundary returns worker-quickjs (caps.worker true). To assert the no-downgrade rule we
    // rely on the unit above; the decide path with full caps yields the required strong boundary.
    const d = decidePlacement(
      cleared,
      profile({ clientExecution: 'allow-worker-quickjs', allowedExecutionProfiles: ['sandbox-worker'] }),
      FULL_CAPS,
      req({ optIn: { placement: 'client', profile: 'strict' } }),
      { detector, emit },
    );
    expect(d.placement).toBe('client');
    expect(d.boundary).toBe('worker-quickjs'); // the strong boundary, never a weaker 'worker'
  });

  it('honors an EXPLICIT wasm:false cap — quickjs required but WASM blocked → server, NOT a plain Worker (FR-024/FR-015)', () => {
    // 026 FR-024 runtime half: the kit already keys the quickjs boundary on the `wasm` cap
    // (kit-html/src/policy/placement.ts); the runtime ladder now mirrors it. A WASM-blocked device on
    // an `allow-worker-quickjs` route must fall to the SERVER (the strong boundary cannot be
    // instantiated), never silently downgrade to a plain Worker (FR-015, NFR-008).
    const emit = vi.fn();
    const noWasm: ClientRuntimeCapabilities = { ...FULL_CAPS, wasm: false };
    const detector: ClientRuntimeDetector = { detect: () => noWasm };
    const d = decidePlacement(
      cleared,
      profile({ clientExecution: 'allow-worker-quickjs', allowedExecutionProfiles: ['sandbox-worker'] }),
      noWasm,
      req({ optIn: { placement: 'client', profile: 'strict' } }),
      { detector, emit },
    );
    // Resolved to the SERVER with the capability-shortfall reason — never `client`/`worker-quickjs`.
    expect(d.placement).toBe('server-edge');
    expect(d.reason).toBe('capability-unavailable');
    expect(d.boundary).toBeUndefined();
    // A capability shortfall is a DOWNGRADE, not a policy refusal (FR-016).
    expect(isPlacementRefusal('capability-unavailable')).toBe(false);
    expect((emit.mock.calls[0]![0] as PlacementEvent).kind).toBe('placement-downgrade');
    // The ladder unit agrees in isolation: quickjs required + wasm:false ⇒ fall to server.
    expect(resolveBoundary('allow-worker-quickjs', noWasm)).toEqual({ kind: 'fall-to-server' });
  });

  it('wasm:true reaches the quickjs boundary (the cap is the discriminator, not a blanket block)', () => {
    const withWasm: ClientRuntimeCapabilities = { ...FULL_CAPS, wasm: true };
    const detector: ClientRuntimeDetector = { detect: () => withWasm };
    const d = decidePlacement(
      cleared,
      profile({ clientExecution: 'allow-worker-quickjs', allowedExecutionProfiles: ['sandbox-worker'] }),
      withWasm,
      req({ optIn: { placement: 'client', profile: 'strict' } }),
      { detector },
    );
    expect(d.placement).toBe('client');
    expect(d.boundary).toBe('worker-quickjs');
    expect(resolveBoundary('allow-worker-quickjs', withWasm)).toEqual({
      kind: 'boundary',
      boundary: 'worker-quickjs',
    });
  });

  it('OMITTED wasm is assumed available — prior behavior preserved (additive, byte-for-byte)', () => {
    // FULL_CAPS carries no `wasm` field; the quickjs boundary is still reached (omitted ⇒ available),
    // so an existing caller that never set the cap is completely unaffected.
    expect(FULL_CAPS).not.toHaveProperty('wasm');
    const d = decidePlacement(
      cleared,
      profile({ clientExecution: 'allow-worker-quickjs', allowedExecutionProfiles: ['sandbox-worker'] }),
      FULL_CAPS,
      req({ optIn: { placement: 'client', profile: 'strict' } }),
      { detector: { detect: () => FULL_CAPS } },
    );
    expect(d.placement).toBe('client');
    expect(d.boundary).toBe('worker-quickjs');
    // The ladder unit: omitted wasm + worker ⇒ the strong boundary (not a fall-to-server).
    expect(resolveBoundary('allow-worker-quickjs', FULL_CAPS)).toEqual({
      kind: 'boundary',
      boundary: 'worker-quickjs',
    });
  });

  it('a plain allow-worker route is unaffected by wasm:false (only the quickjs boundary needs WASM)', () => {
    // wasm gates the QuickJS-WASM guest, not a plain Worker — an `allow-worker` route still reaches it.
    const noWasm: ClientRuntimeCapabilities = { ...FULL_CAPS, wasm: false };
    const d = decidePlacement(
      cleared,
      profile({ clientExecution: 'allow-worker', allowedExecutionProfiles: ['sandbox-worker'] }),
      noWasm,
      req({ optIn: { placement: 'client', profile: 'strict' } }),
      { detector: { detect: () => noWasm } },
    );
    expect(d.placement).toBe('client');
    expect(d.boundary).toBe('worker'); // a plain Worker does not require WASM
  });

  it('treats optIn "auto" as opted-in to the client decision', () => {
    const detector: ClientRuntimeDetector = { detect: () => FULL_CAPS };
    const d = decidePlacement(
      cleared,
      profile({ clientExecution: 'allow-worker', allowedExecutionProfiles: ['sandbox-worker'] }),
      FULL_CAPS,
      req({ optIn: { placement: 'auto', profile: 'strict' } }),
      { detector },
    );
    expect(d.placement).toBe('client');
  });

  it('createPlacementDecider binds the detector/sink seam (FR-001)', () => {
    const detect = vi.fn(() => FULL_CAPS);
    const decider = createPlacementDecider({ detector: { detect } });
    const d = decider.decide(
      cleared,
      profile({ clientExecution: 'allow-worker', allowedExecutionProfiles: ['sandbox-worker'] }),
      FULL_CAPS,
      req({ optIn: { placement: 'client', profile: 'strict' } }),
    );
    expect(d.placement).toBe('client');
    expect(detect).toHaveBeenCalledOnce();
  });
});

describe('Trusted-Types-unenforceable governance (FR-013/021)', () => {
  // An otherwise client-eligible request whose runtime CANNOT enforce Trusted Types (Firefox/Safari).
  const NO_TT: ClientRuntimeCapabilities = { ...FULL_CAPS, trustedTypesEnforced: false };
  const allowWorker = (): PlacementProfile =>
    profile({ clientExecution: 'allow-worker', allowedExecutionProfiles: ['sandbox-worker'] });

  it('DEFAULT: client eligible but Trusted Types unenforceable → SERVER fallback (never proceeds)', () => {
    const emit = vi.fn();
    const d = decidePlacement(
      cleared,
      allowWorker(),
      NO_TT,
      // No onUnenforceableTrustedTypes on the opt-in ⇒ the decided default applies.
      req({ optIn: { placement: 'client', profile: 'strict' } }),
      { emit },
    );
    // The whole point of FR-021: do NOT run governed client code without the TT guarantee.
    expect(d.placement).toBe('server-edge');
    expect(d.reason).toBe('trusted-types-unenforceable');
    expect(d.boundary).toBeUndefined();
    // It is a DOWNGRADE (the profile permitted the client tier), not a policy refusal (FR-016).
    expect(emit).toHaveBeenCalledTimes(1);
    const ev = emit.mock.calls[0]![0] as PlacementEvent;
    expect(ev.kind).toBe('placement-downgrade');
    expect(ev.resolvedTo).toBe('server-edge');
    expect(ev.reason).toBe('trusted-types-unenforceable');
    expect(isPlacementRefusal('trusted-types-unenforceable')).toBe(false);
  });

  it("the default constant is 'server-fallback' (the decided, safe direction toward the server)", () => {
    expect(DEFAULT_ON_UNENFORCEABLE_TRUSTED_TYPES).toBe('server-fallback');
  });

  it("OPT-IN: a route choosing onUnenforceableTrustedTypes: 'proceed' runs on the Worker boundary anyway", () => {
    const emit = vi.fn();
    const d = decidePlacement(
      cleared,
      allowWorker(),
      NO_TT,
      req({ optIn: { placement: 'client', profile: 'strict', onUnenforceableTrustedTypes: 'proceed' } }),
      { emit },
    );
    // The route explicitly accepted the boundary-only guarantee; no downgrade, no event.
    expect(d.placement).toBe('client');
    expect(d.boundary).toBe('worker');
    expect(d.reason).toBe('client-eligible');
    expect(emit).not.toHaveBeenCalled();
  });

  it("explicit 'server-fallback' opt-in is identical to the default (server-edge + downgrade)", () => {
    const d = decidePlacement(
      cleared,
      allowWorker(),
      NO_TT,
      req({
        optIn: { placement: 'client', profile: 'strict', onUnenforceableTrustedTypes: 'server-fallback' },
      }),
    );
    expect(d.placement).toBe('server-edge');
    expect(d.reason).toBe('trusted-types-unenforceable');
  });

  it('when Trusted Types IS enforced, the client tier is reached regardless of the opt-in', () => {
    for (const onUnenforceableTrustedTypes of ['server-fallback', 'proceed'] as const) {
      const d = decidePlacement(
        cleared,
        allowWorker(),
        FULL_CAPS, // trustedTypesEnforced: true
        req({ optIn: { placement: 'client', profile: 'strict', onUnenforceableTrustedTypes } }),
      );
      expect(d.placement).toBe('client');
      expect(d.boundary).toBe('worker');
      expect(d.reason).toBe('client-eligible');
    }
  });

  it('the quickjs boundary ALSO server-falls-back by default when Trusted Types is unenforceable', () => {
    const d = decidePlacement(
      cleared,
      profile({ clientExecution: 'allow-worker-quickjs', allowedExecutionProfiles: ['sandbox-worker'] }),
      NO_TT,
      req({ optIn: { placement: 'client', profile: 'strict' } }),
    );
    expect(d.placement).toBe('server-edge');
    expect(d.reason).toBe('trusted-types-unenforceable');
    // …and 'proceed' keeps the STRONG boundary, never a downgraded one (FR-015).
    const proceed = decidePlacement(
      cleared,
      profile({ clientExecution: 'allow-worker-quickjs', allowedExecutionProfiles: ['sandbox-worker'] }),
      NO_TT,
      req({ optIn: { placement: 'client', profile: 'strict', onUnenforceableTrustedTypes: 'proceed' } }),
    );
    expect(proceed.placement).toBe('client');
    expect(proceed.boundary).toBe('worker-quickjs');
  });
});

describe('the placement ladder + classifier (026 §9.4)', () => {
  it('maps clientExecution levels to their required boundary (the trust floor)', () => {
    expect(requiredBoundary('allow-worker')).toBe('worker');
    expect(requiredBoundary('allow-worker-quickjs')).toBe('worker-quickjs');
    expect(requiredBoundary('deny')).toBeUndefined();
  });

  it('resolveBoundary falls to server when client execution is denied', () => {
    expect(resolveBoundary('deny', FULL_CAPS)).toEqual({ kind: 'fall-to-server' });
  });

  it('classify marks execution eligibility off the Worker and model eligibility off webgpu+webllm/promptApi (FR-007/014)', () => {
    expect(classifyClientCaps({ ...NO_CLIENT_RUNTIME, worker: true }).executionEligible).toBe(true);
    expect(classifyClientCaps(NO_CLIENT_RUNTIME).executionEligible).toBe(false);
    expect(
      classifyClientCaps({ ...NO_CLIENT_RUNTIME, webgpu: true, webllm: true }).modelEligible,
    ).toBe(true);
    expect(classifyClientCaps({ ...NO_CLIENT_RUNTIME, promptApi: true }).modelEligible).toBe(true);
    expect(classifyClientCaps({ ...NO_CLIENT_RUNTIME, webgpu: true }).modelEligible).toBe(false);
  });

  it('isRefusal distinguishes a policy refusal from a capability downgrade (FR-016)', () => {
    expect(isPlacementRefusal('denied-by-profile')).toBe(true);
    expect(isPlacementRefusal('profile-not-allowlisted')).toBe(true);
    expect(isPlacementRefusal('no-runtime-detected')).toBe(false);
    expect(isPlacementRefusal('capability-unavailable')).toBe(false);
  });

  it('the placement floor forbids iframes and uncleared client execution always (FR-017, NFR-002)', () => {
    expect(PLACEMENT_FLOOR.noIframeEver).toBe(true);
    expect(PLACEMENT_FLOOR.gateBeforeExecution).toBe(true);
    expect(PLACEMENT_FLOOR.noClientExecOfUnclearedOutput).toBe(true);
    expect(PLACEMENT_FLOOR.ladderNeverDowngradesIsolation).toBe(true);
  });
});
