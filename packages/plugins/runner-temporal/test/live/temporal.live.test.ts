/**
 * @ever-zero/plugin-runner-temporal — the LIVE credential suite (055-durable-execution-providers,
 * FR-007/FR-011; CLAUDE.md live-cred rule). The default `temporal-mapping.test.ts` drives a FAKE
 * `TemporalClientSurface` — faithful for the workflow→job mapping, but it cannot prove the REAL
 * `@temporalio/client` shape (`Connection.connect({ apiKey })`, `client.workflow.start/getHandle`,
 * `handle.describe().status.name`) still lines up with the live SDK. This suite closes that gap:
 * when a live Temporal server + the client SDK are present, it drives the REAL provider (the lazy
 * SDK loader, NOT an injected fake) through start → status → end, end-to-end, for real.
 *
 * SKIP-GREEN by default (the creds-free suite is unaffected): the `@temporalio/client` SDK is an
 * OPTIONAL peer this package deliberately does NOT depend on (structural surface), AND the workflow
 * needs a running Temporal server — so the live legs are gated on BOTH the secret
 * (`TEMPORAL_API_KEY`) AND the non-secret address (`TEMPORAL_ADDRESS`), read from
 * `Workspace/.config/*.env`. With neither present they SKIP green. See README "Live test
 * (TODO(live))" for the exact prerequisites (a Temporal worker running the `everDurableJob`
 * workflow on the `ever-durable` task queue).
 */

import { describe, it, expect } from 'vitest';

import { DurableNotProvisionedError } from '@ever-zero/core';

import {
  createTemporalDurableProvider,
  TEMPORAL_RUNNER,
  TEMPORAL_API_KEY_NAME,
} from '../../src/temporal-provider.js';
import { hasCred } from './creds.js';

// The live workflow needs the TEMPORAL_API_KEY secret AND the non-secret TEMPORAL_ADDRESS config.
const HAS = hasCred(TEMPORAL_API_KEY_NAME, 'TEMPORAL_ADDRESS');

describe.skipIf(!HAS)('LIVE @ever-zero/plugin-runner-temporal — real @temporalio/client workflow round-trip', () => {
  it('start → status → end drives a REAL Workflow Execution through the lazy SDK loader (FR-007)', async () => {
    // The REAL provider: no injected `client`, so it uses `lazyTemporalClientLoader` (dynamic-imports
    // the installed @temporalio/client) against the live address. The apiKey rides BY NAME from env.
    const provider = createTemporalDurableProvider({ address: process.env['TEMPORAL_ADDRESS']! });
    expect(provider.runner).toBe(TEMPORAL_RUNNER);

    const handle = await provider.start({ kind: 'task', ref: `ever-live-${Date.now()}` });
    expect(handle.runner).toBe(TEMPORAL_RUNNER);
    expect(typeof handle.id).toBe('string');

    const status = await provider.status(handle.id);
    expect(['starting', 'running', 'ended']).toContain(status.state);

    // Terminate the durable Workflow Execution (idempotent) so the live run leaves no orphan.
    await provider.end(handle.id, 'closed');
  });
});

// A creds-free ASSERTION that runs ALWAYS: with an address but a BLANK api key (and no allowInsecure)
// the provider fails LAZILY with the typed not-provisioned error (never an empty credential on the
// wire, T5) — the honest absent-cred contract the live path complements.
describe('@ever-zero/plugin-runner-temporal — absent-cred contract (always runs, creds-free)', () => {
  it('a configured address + a blank TEMPORAL_API_KEY fails start() with the typed not-provisioned error', async () => {
    const provider = createTemporalDurableProvider({
      address: 'temporal.invalid:7233',
      env: { [TEMPORAL_API_KEY_NAME]: '   ' }, // blank ⇒ ABSENT
    });
    await expect(provider.start({ kind: 'task', ref: 'x' })).rejects.toBeInstanceOf(
      DurableNotProvisionedError,
    );
  });
});
