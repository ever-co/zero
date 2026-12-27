/**
 * @ever-zero/plugin-runner-rivet — the LIVE credential suite (055-durable-execution-providers, FR-007/
 * FR-011; CLAUDE.md live-cred rule). The default `rivet-mapping.test.ts` drives a FAKE
 * `RivetActorSurface` — faithful for the actor→job mapping, but it cannot prove the REAL RivetKit
 * client shape (`createClient({ endpoint, token }).getOrCreate(...)`, the actor state()/connect()/
 * terminate() surface) still lines up with the live SDK. This suite closes that gap: when a live
 * Rivet backend + the RivetKit SDK are present, it drives the REAL provider (the lazy SDK loader,
 * NOT an injected fake) through start → status → attach → end, end-to-end, for real.
 *
 * SKIP-GREEN by default (the creds-free suite is unaffected): the RivetKit SDK is an OPTIONAL peer
 * this package deliberately does NOT depend on (structural surface), AND the durable actor needs a
 * running Rivet endpoint — so the live legs are gated on BOTH the secret (`RIVET_TOKEN`) AND the
 * non-secret endpoint (`RIVET_ENDPOINT`), read from the local `*.env` credentials folder. With neither present
 * they SKIP green. See README "Live test (TODO(live))" for the exact prerequisites.
 */

import { describe, it, expect } from 'vitest';

import { DurableNotProvisionedError } from '@ever-zero/core';

import {
  createRivetDurableProvider,
  RIVET_RUNNER,
  RIVET_TOKEN_NAME,
} from '../../src/rivet-provider.js';
import { hasCred } from './creds.js';

// The live actor needs the RIVET_TOKEN secret AND the non-secret RIVET_ENDPOINT config (the
// `runners.rivet.endpoint` value). Absent either ⇒ skip green.
const HAS = hasCred(RIVET_TOKEN_NAME, 'RIVET_ENDPOINT');

describe.skipIf(!HAS)('LIVE @ever-zero/plugin-runner-rivet — real RivetKit actor round-trip', () => {
  it('start → attach → end drives a REAL durable actor through the lazy SDK loader (FR-007, R4)', async () => {
    // The REAL provider: no injected `surface`, so it uses `lazyRivetSurfaceLoader` (dynamic-imports
    // the installed RivetKit SDK) against the live endpoint. The token rides BY NAME from process.env.
    const provider = createRivetDurableProvider({ endpoint: process.env['RIVET_ENDPOINT']! });
    expect(provider.runner).toBe(RIVET_RUNNER);

    const handle = await provider.start({ kind: 'task', ref: `ever-live-${Date.now()}` });
    expect(handle.runner).toBe(RIVET_RUNNER);
    expect(typeof handle.id).toBe('string');

    // status re-reads the live actor state; attach opens the real WS event stream (a byte/event pipe,
    // never a raw relay URL — R4); end terminates the actor + its workflow (idempotent).
    const status = await provider.status(handle.id);
    expect(['starting', 'running', 'ended']).toContain(status.state);

    const channel = await provider.attach(handle.id);
    expect(typeof channel.send).toBe('function');

    await provider.end(handle.id, 'closed');
  });
});

// A creds-free ASSERTION that runs ALWAYS: with an endpoint but a BLANK token the provider fails
// LAZILY with the typed not-provisioned error (never an empty credential on the wire, R5) — the
// honest absent-cred contract the live path complements (so the file is not vacuous when skipped).
describe('@ever-zero/plugin-runner-rivet — absent-cred contract (always runs, creds-free)', () => {
  it('a configured endpoint + a blank RIVET_TOKEN fails start() with the typed not-provisioned error', async () => {
    const provider = createRivetDurableProvider({
      endpoint: 'https://rivet.invalid',
      env: { [RIVET_TOKEN_NAME]: '   ' }, // blank ⇒ ABSENT
    });
    await expect(provider.start({ kind: 'task', ref: 'x' })).rejects.toBeInstanceOf(
      DurableNotProvisionedError,
    );
  });
});
