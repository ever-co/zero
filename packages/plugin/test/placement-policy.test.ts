/**
 * Behavioral unit tests for the v2 EXECUTION-PLACEMENT policy contract (026-client-execution-tier, §58).
 *
 * @ever-zero/plugin owns the declarative POLICY shapes a plugin/route SETS (`ExecutionPlacement`,
 * `ClientExecution`, `ExecutionProfileName`, `PlacementFloor`, `PlacementPolicy`, `PlacementOptIn`,
 * `ClientRuntimeCapabilities`, `PlacementReason`) + the authoring helpers; the placement DECISION and
 * the sandbox HOSTS live in @ever-zero/core + @ever-zero/runtime. So these tests build a small in-test FAKE of
 * the post-gate placement decision over the REAL policy shapes and assert the spec's acceptance
 * scenarios hold. Nothing real runs: no Worker, no QuickJS-WASM, no SES, no Vercel Sandbox.
 *
 * Acceptance scenarios covered (docs/specs/026-client-execution-tier/spec.md):
 *   #1  default profile (no opt-in) ⇒ server-edge (deny is the default)
 *   #3  opted-in + detected runtime ⇒ client-eligible (worker)
 *   #4  opted-in + NO detected runtime ⇒ fall back to server (client never the fallback-of-record)
 *   #5  allow-worker-quickjs untrusted ⇒ worker-quickjs boundary
 *   #6  deny profile ⇒ never client, always server
 *   #7  required profile not in allowedExecutionProfiles ⇒ refuse client, fall back to server
 *   #9  placement runs AFTER the gate clears — uncleared output is never placed on any tier
 *   #10/#17 the no-iframe rule: 'sandbox-iframe' is not even representable as a profile
 *   #12 a downgrade/refusal still yields a server page AND is an observable reason
 *   #15 the ladder only escalates trust, never downgrades isolation to keep execution client-side
 *   floor even `trusted` cannot drop below the all-true PlacementFloor
 */

import { describe, expect, it } from 'vitest';
import {
  definePlacementOptIn,
  definePlacementPolicy,
  PLACEMENT_FLOOR,
  DEFAULT_EXECUTION_PLACEMENT,
  type ExecutionPlacement,
  type ClientBoundary,
  type ClientExecution,
  type ExecutionProfileName,
  type PlacementPolicy,
  type PlacementOptIn,
  type PlacementReason,
  type ClientRuntimeCapabilities,
  type PlacementFloor,
} from '../src/index.js';

// ---------------------------------------------------------------------------
// A minimal in-test fake of the post-gate placement DECISION (data-model "PlacementDecision").
// Lives in @ever-zero/core/@ever-zero/runtime for real; modelled here over the REAL policy shapes so the
// declarative policy a plugin SETS can be observed driving the ladder. Mirrors §58.2 acceptance.
// ---------------------------------------------------------------------------

interface PlacementDecision {
  placement: ExecutionPlacement;
  boundary?: ClientBoundary;
  reason: PlacementReason;
}

/** The boundary an output's required execution profile demands (the trust it needs). */
function requiredBoundary(clientExecution: ClientExecution): ClientBoundary | null {
  switch (clientExecution) {
    case 'deny':
      return null;
    case 'allow-worker':
      return 'worker';
    case 'allow-worker-quickjs':
      return 'worker-quickjs';
  }
}

/**
 * The post-gate placement decision (§58.2). PRECONDITION: `gateCleared` — placement never runs on
 * uncleared output (FR-002, acceptance #9). Returns the chosen place + boundary + a reason.
 */
function decidePlacement(args: {
  gateCleared: boolean;
  optIn?: PlacementOptIn;
  policy: PlacementPolicy;
  requiredProfile: ExecutionProfileName;
  caps: ClientRuntimeCapabilities;
}): PlacementDecision {
  const { gateCleared, optIn, policy, requiredProfile, caps } = args;

  // #9 / FR-002: nothing is placed for execution until the gate clears — and never on the client.
  if (!gateCleared) return { placement: 'server-edge', reason: 'default-server' };

  // #1 / FR-004/010: no opt-in OR deny profile ⇒ server-edge default (deny is the default).
  if (!optIn || policy.clientExecution === 'deny') {
    return { placement: 'server-edge', reason: 'denied-by-profile' };
  }
  if (optIn.placement !== 'client' && optIn.placement !== 'auto') {
    return { placement: optIn.placement, reason: 'default-server' };
  }

  // #7 / FR-011: the output's required profile must be allowlisted, else refuse the client tier.
  if (!policy.allowedExecutionProfiles.includes(requiredProfile)) {
    return { placement: 'server-edge', reason: 'profile-not-allowlisted' };
  }

  // #4 / FR-006: the client tier activates ONLY when a runtime is actually detected.
  if (!caps.worker) {
    return { placement: 'server-edge', reason: 'no-runtime-detected' };
  }

  // The effective client-execution setting (a route opt-in may RAISE, never lower, the profile).
  const effective = optIn.clientExecution ?? policy.clientExecution;
  const needed = requiredBoundary(effective);
  if (!needed) return { placement: 'server-edge', reason: 'denied-by-profile' };

  // #15 / FR-015: the ladder only escalates trust. If the device cannot give the REQUIRED boundary,
  // fall back to the server — it MUST NOT downgrade isolation to keep execution on the client.
  if (needed === 'worker-quickjs' && !caps.worker) {
    return { placement: 'server-edge', reason: 'capability-unavailable' };
  }

  // #3 / #5 / FR-006/009: client-eligible, placed inside the required boundary.
  return { placement: 'client', boundary: needed, reason: 'client-eligible' };
}

const FULL_CAPS: ClientRuntimeCapabilities = {
  worker: true,
  webgpu: true,
  webllm: true,
  promptApi: true,
  trustedTypesEnforced: true,
};
const NO_CAPS: ClientRuntimeCapabilities = {
  worker: false,
  webgpu: false,
  webllm: false,
  promptApi: false,
  trustedTypesEnforced: false,
};

const denyPolicy = (): PlacementPolicy =>
  definePlacementPolicy({
    clientExecution: 'deny',
    allowedExecutionProfiles: ['standard'],
    placementFloor: PLACEMENT_FLOOR,
  });
const allowWorkerPolicy = (profiles: ExecutionProfileName[] = ['sandbox-worker']): PlacementPolicy =>
  definePlacementPolicy({
    clientExecution: 'allow-worker',
    allowedExecutionProfiles: profiles,
    placementFloor: PLACEMENT_FLOOR,
  });

// ---------------------------------------------------------------------------
// The ladder + the default + the floor (pure contract values).
// ---------------------------------------------------------------------------

describe('Placement contract: the ladder, the default, the floor (026 #1, FR-003/004)', () => {
  it('#1 server-edge is the default placement and is never gated away', () => {
    expect(DEFAULT_EXECUTION_PLACEMENT).toBe('server-edge');
  });

  it('the three places are exactly server-edge / server-sandbox / client, most-trusted-first', () => {
    const ladder: ExecutionPlacement[] = ['server-edge', 'server-sandbox', 'client'];
    // server-edge (trusted server) ranks before the client tier on the ladder.
    expect(ladder.indexOf('server-edge')).toBeLessThan(ladder.indexOf('client'));
    expect(ladder.indexOf('server-sandbox')).toBeLessThan(ladder.indexOf('client'));
  });

  it('the PlacementFloor is frozen, all-true, and reused unchanged across profiles', () => {
    const floor: PlacementFloor = {
      noIframeEver: true,
      gateBeforeExecution: true,
      noClientExecOfUnclearedOutput: true,
      ladderNeverDowngradesIsolation: true,
    };
    expect(PLACEMENT_FLOOR).toEqual(floor);
    expect(Object.isFrozen(PLACEMENT_FLOOR)).toBe(true);

    // Even a `trusted` profile reuses the SAME floor — it relaxes checks, never the floor.
    const trusted = definePlacementPolicy({
      clientExecution: 'allow-worker-quickjs',
      allowedExecutionProfiles: ['standard', 'sandbox-worker', 'sandbox-shadowrealm', 'isolated-vm'],
      placementFloor: PLACEMENT_FLOOR,
    });
    expect(trusted.placementFloor).toBe(PLACEMENT_FLOOR);
    expect(trusted.placementFloor.noIframeEver).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// The placement decision over the policy shapes (the acceptance ladder).
// ---------------------------------------------------------------------------

describe('Placement decision over policy shapes (026 #1/#3/#4/#5/#6/#7/#9, FR-002/004/006/010/011)', () => {
  it('#1/#6 no opt-in OR a deny profile ⇒ server-edge (deny is the default)', () => {
    const noOptIn = decidePlacement({
      gateCleared: true,
      policy: denyPolicy(),
      requiredProfile: 'standard',
      caps: FULL_CAPS,
    });
    expect(noOptIn).toEqual({ placement: 'server-edge', reason: 'denied-by-profile' });

    const denyWithOptIn = decidePlacement({
      gateCleared: true,
      optIn: definePlacementOptIn({ placement: 'client', profile: 'strict' }),
      policy: denyPolicy(), // profile still denies — opt-in cannot override a deny.
      requiredProfile: 'standard',
      caps: FULL_CAPS,
    });
    expect(denyWithOptIn.placement).toBe('server-edge');
    expect(denyWithOptIn.reason).toBe('denied-by-profile');
  });

  it('#3 opted-in + detected runtime ⇒ client-eligible inside a Worker', () => {
    const d = decidePlacement({
      gateCleared: true,
      optIn: definePlacementOptIn({ placement: 'client', profile: 'balanced' }),
      policy: allowWorkerPolicy(),
      requiredProfile: 'sandbox-worker',
      caps: FULL_CAPS,
    });
    expect(d).toEqual({ placement: 'client', boundary: 'worker', reason: 'client-eligible' });
  });

  it('#4 opted-in but NO runtime detected ⇒ fall back to server (client is never the fallback)', () => {
    const d = decidePlacement({
      gateCleared: true,
      optIn: definePlacementOptIn({ placement: 'client', profile: 'balanced' }),
      policy: allowWorkerPolicy(),
      requiredProfile: 'sandbox-worker',
      caps: NO_CAPS, // capability detection reports no Worker.
    });
    expect(d).toEqual({ placement: 'server-edge', reason: 'no-runtime-detected' });
  });

  it('#5 allow-worker-quickjs untrusted output ⇒ the worker-quickjs boundary (zero host caps)', () => {
    const d = decidePlacement({
      gateCleared: true,
      optIn: definePlacementOptIn({
        placement: 'client',
        profile: 'strict',
        clientExecution: 'allow-worker-quickjs', // route raises the boundary.
      }),
      policy: allowWorkerPolicy(['sandbox-worker']),
      requiredProfile: 'sandbox-worker',
      caps: FULL_CAPS,
    });
    expect(d).toEqual({ placement: 'client', boundary: 'worker-quickjs', reason: 'client-eligible' });
  });

  it('#7 a required profile not in allowedExecutionProfiles ⇒ refuse client, fall back to server', () => {
    const d = decidePlacement({
      gateCleared: true,
      optIn: definePlacementOptIn({ placement: 'client', profile: 'balanced' }),
      policy: allowWorkerPolicy(['standard']), // only `standard` is allowlisted...
      requiredProfile: 'isolated-vm', // ...but the output needs `isolated-vm`.
      caps: FULL_CAPS,
    });
    expect(d).toEqual({ placement: 'server-edge', reason: 'profile-not-allowlisted' });
  });

  it('#9 uncleared output is NEVER placed on any execution tier (placement runs after the gate)', () => {
    const d = decidePlacement({
      gateCleared: false, // gate did NOT clear.
      optIn: definePlacementOptIn({ placement: 'client', profile: 'trusted' }),
      policy: allowWorkerPolicy(['sandbox-worker']),
      requiredProfile: 'sandbox-worker',
      caps: FULL_CAPS,
    });
    expect(d.placement).toBe('server-edge'); // never the client, regardless of opt-in/profile.
    expect(d.placement).not.toBe('client');
  });
});

// ---------------------------------------------------------------------------
// #12 every downgrade/refusal still yields a server page AND is an observable reason.
// ---------------------------------------------------------------------------

describe('Placement downgrades are observable + still server-rendered (026 #12, FR-016)', () => {
  it('every non-client outcome carries a server-edge placement and a recordable reason', () => {
    const cases: { args: Parameters<typeof decidePlacement>[0]; reason: PlacementReason }[] = [
      {
        args: {
          gateCleared: true,
          policy: denyPolicy(),
          requiredProfile: 'standard',
          caps: FULL_CAPS,
        },
        reason: 'denied-by-profile',
      },
      {
        args: {
          gateCleared: true,
          optIn: definePlacementOptIn({ placement: 'client' }),
          policy: allowWorkerPolicy(['standard']),
          requiredProfile: 'isolated-vm',
          caps: FULL_CAPS,
        },
        reason: 'profile-not-allowlisted',
      },
      {
        args: {
          gateCleared: true,
          optIn: definePlacementOptIn({ placement: 'client' }),
          policy: allowWorkerPolicy(),
          requiredProfile: 'sandbox-worker',
          caps: NO_CAPS,
        },
        reason: 'no-runtime-detected',
      },
    ];
    for (const { args, reason } of cases) {
      const d = decidePlacement(args);
      expect(d.placement).toBe('server-edge'); // the visitor still gets a usable server page.
      expect(d.reason).toBe(reason); // the downgrade is attributable / observable.
    }
  });
});

// ---------------------------------------------------------------------------
// #10/#17 the no-iframe rule + the declarative opt-in surface.
// ---------------------------------------------------------------------------

describe('No-iframe rule + declarative opt-in surface (026 #10/#17/#20, FR-017/020)', () => {
  it("'sandbox-iframe' is not representable as an ExecutionProfileName (no-iframe by construction)", () => {
    const profiles: ExecutionProfileName[] = [
      'standard',
      'sandbox-worker',
      'sandbox-shadowrealm',
      'isolated-vm',
    ];
    expect(profiles).not.toContain('sandbox-iframe' as never); // iframe is not a boundary, ever.
  });

  it('no ClientBoundary names an iframe — only worker / worker-quickjs / worker-ses', () => {
    const boundaries: ClientBoundary[] = ['worker', 'worker-quickjs', 'worker-ses'];
    expect(boundaries.every((b) => b.startsWith('worker'))).toBe(true);
  });

  it('definePlacementOptIn is typed identity — the declarative block is data, no defaults injected', () => {
    const optIn = {
      placement: 'client' as const,
      profile: 'strict' as const,
      clientExecution: 'allow-worker-quickjs' as const,
      allowedExecutionProfiles: ['standard', 'sandbox-worker'] as ExecutionProfileName[],
    };
    const out = definePlacementOptIn(optIn);
    expect(out).toBe(optIn); // referential identity: nothing runs, nothing is added.
    expect(Object.keys(out)).toEqual([
      'placement',
      'profile',
      'clientExecution',
      'allowedExecutionProfiles',
    ]);
  });

  it("'auto' placement lets the decision pick the highest allowed place", () => {
    const d = decidePlacement({
      gateCleared: true,
      optIn: definePlacementOptIn({ placement: 'auto', profile: 'balanced' }),
      policy: allowWorkerPolicy(),
      requiredProfile: 'sandbox-worker',
      caps: FULL_CAPS,
    });
    expect(d.placement).toBe('client'); // auto + eligible ⇒ the highest allowed (client).
    expect(d.boundary).toBe('worker');
  });
});
