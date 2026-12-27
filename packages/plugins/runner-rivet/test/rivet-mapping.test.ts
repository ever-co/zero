/**
 * The Rivet actor→job mapping over a FAKE actor surface (055 T017; contracts/runner-rivet.ts
 * R3/R4/R5/R6; FR-007; NFR-005/NFR-006).
 * @ever-zero/plugin-runner-rivet · test/rivet-mapping.test.ts
 *
 * Covers: start→getOrCreate(+the spec as content-free actor input), status→state translation,
 * attach→the WS event stream adapted to a DurableChannel (a byte/event pipe, NOT a raw relay URL),
 * end→terminate; OPT-IN (the kernel default stays `process` when unselected — asserted against a
 * REAL kernel boot); blank RIVET_TOKEN ⇒ ABSENT (typed not-provisioned, never an empty credential);
 * missing endpoint = a distinct NON-SECRET config error; absent SDK ⇒ the same typed state; the
 * adapted channel carries bytes verbatim and never executes them.
 */

import { describe, it, expect } from 'vitest';
import type { DurableEndedReason, DurableMessage } from '@ever-zero/core';
import { bootFromPlugins } from '@ever-zero/kernel';
import {
  adaptRivetConnectionToChannel,
  createRivetDurableProvider,
  durableStateOfRivetStatus,
  rivetEndpointFromConfig,
  RIVET_TOKEN_NAME,
  type RivetActorConnection,
  type RivetActorHandle,
  type RivetActorSurface,
} from '../src/index.js';

/** A FAKE RivetKit — records every call; streams through an in-memory event bus. */
function makeFakeRivet() {
  const calls: string[] = [];
  const actors = new Map<string, FakeActor>();

  class FakeActor implements RivetActorHandle {
    readonly key: string;
    readonly input: Readonly<Record<string, unknown>> | undefined;
    status = 'running';
    terminatedWith: DurableEndedReason | undefined;
    readonly downlink = new Set<(msg: DurableMessage) => void>();
    readonly uplink: DurableMessage[] = [];
    readonly closers = new Set<(reason: DurableEndedReason) => void>();
    constructor(key: string, input?: Readonly<Record<string, unknown>>) {
      this.key = key;
      this.input = input;
    }
    async connect(): Promise<RivetActorConnection> {
      calls.push(`connect:${this.key}`);
      return {
        send: (msg) => this.uplink.push(msg),
        onMessage: (l) => {
          this.downlink.add(l);
          return () => this.downlink.delete(l);
        },
        onClose: (l) => {
          this.closers.add(l);
          return () => this.closers.delete(l);
        },
      };
    }
    async state(): Promise<{ status?: string }> {
      calls.push(`state:${this.key}`);
      return { status: this.status };
    }
    async terminate(reason: DurableEndedReason): Promise<void> {
      calls.push(`terminate:${this.key}:${reason}`);
      this.terminatedWith = reason;
      this.status = 'ended';
      for (const l of [...this.closers]) l(reason);
    }
    emit(msg: DurableMessage): void {
      for (const l of [...this.downlink]) l(msg);
    }
  }

  const surface: RivetActorSurface = {
    async getOrCreate(key, opts) {
      calls.push(`getOrCreate:${key}`);
      const existing = actors.get(key);
      if (existing !== undefined) return existing;
      const actor = new FakeActor(key, opts);
      actors.set(key, actor);
      return actor;
    },
  };
  return { surface, calls, actors };
}

const goodEnv = { [RIVET_TOKEN_NAME]: 'rvt-test-token' };

function provider(fake = makeFakeRivet(), env: Record<string, string | undefined> = goodEnv) {
  return {
    fake,
    provider: createRivetDurableProvider({
      endpoint: 'rivet.internal.example:8080',
      env,
      surface: async () => fake.surface,
    }),
  };
}

describe('the actor→job mapping (R4)', () => {
  it('start → getOrCreate with the content-free spec as actor input; handle carries the rivet token', async () => {
    const { fake, provider: p } = provider();
    const handle = await p.start({
      kind: 'console',
      ref: 'proj',
      payload: { cols: 80 },
      dataRepo: { host: 'github', owner: 'acme', name: 'site' },
    });
    expect(handle.runner).toBe('rivet');
    expect(fake.calls[0]).toBe(`getOrCreate:${handle.id}`);
    const actor = fake.actors.get(handle.id)!;
    expect(actor.input).toEqual({
      kind: 'console',
      ref: 'proj',
      payload: { cols: 80 },
      dataRepo: { host: 'github', owner: 'acme', name: 'site' },
    });
  });

  it('status → state, translated onto the seam lifecycle', async () => {
    const { fake, provider: p } = provider();
    const handle = await p.start({ kind: 'task', ref: 'p' });
    const actor = fake.actors.get(handle.id)!;
    actor.status = 'pending';
    expect((await p.status(handle.id)).state).toBe('starting');
    actor.status = 'running';
    const running = await p.status(handle.id);
    expect(running.state).toBe('running');
    expect(running.ready).toBe(true);
    actor.status = 'completed';
    expect((await p.status(handle.id)).state).toBe('ended');
  });

  it('attach → the WS event stream as a DurableChannel: bytes/events round-trip; NOT a relay URL', async () => {
    const { fake, provider: p } = provider();
    const handle = await p.start({ kind: 'console', ref: 'p' });
    const channel = await p.attach(handle.id);
    expect(channel.bidirectional).toBe(true);
    expect(channel.publishUrl).toBeUndefined(); // the plain client attach has no publish leg
    // No channel field is a raw URL (NFR-001 — the seam is a pipe, not an address).
    for (const value of Object.values(channel)) {
      if (typeof value === 'string') expect(value).not.toMatch(/^(wss?|https?):\/\//);
    }
    const actor = fake.actors.get(handle.id)!;
    const seen: DurableMessage[] = [];
    channel.onMessage((m) => seen.push(m));
    const payload = new TextEncoder().encode('console output');
    actor.emit({ kind: 'bytes', data: payload });
    actor.emit({ kind: 'event', name: 'rebake:done' });
    expect(seen).toEqual([
      { kind: 'bytes', data: payload }, // verbatim — carried, never executed (R6)
      { kind: 'event', name: 'rebake:done' },
    ]);
    channel.send({ kind: 'bytes', data: new Uint8Array([3]) });
    expect(actor.uplink).toEqual([{ kind: 'bytes', data: new Uint8Array([3]) }]);
  });

  it('end → terminate; the channel close fires once with the reason', async () => {
    const { fake, provider: p } = provider();
    const handle = await p.start({ kind: 'rebake', ref: 'p' });
    const channel = await p.attach(handle.id);
    const reasons: DurableEndedReason[] = [];
    channel.onClose((r) => reasons.push(r));
    await p.end(handle.id, 'closed');
    expect(fake.actors.get(handle.id)!.terminatedWith).toBe('closed');
    expect(reasons).toEqual(['closed']);
  });

  it('kind honesty (FR-002): an unsupported custom kind never reaches the backend silently', async () => {
    const { fake, provider: p } = provider();
    // The shipped kinds are console/rebake/task — a custom kind is honest-rejected up front.
    await expect(p.start({ kind: 'video-transcode', ref: 'p' })).rejects.toMatchObject({
      reason: 'unsupported-kind',
    });
    expect(fake.calls).toEqual([]); // nothing was provisioned
  });

  it('the state translation is defensive: unknown live statuses stay running (NFR-007)', () => {
    expect(durableStateOfRivetStatus('active')).toBe('running');
    expect(durableStateOfRivetStatus(undefined)).toBe('running');
    expect(durableStateOfRivetStatus('queued')).toBe('starting');
    expect(durableStateOfRivetStatus('destroyed')).toBe('ended');
  });
});

describe('opt-in + provisioning (R3/R5; NFR-005/NFR-006)', () => {
  it('OPT-IN: with the plugin absent and no runner: selection, the process default wins a REAL boot', async () => {
    const runtime = await bootFromPlugins(
      {
        root: '/virtual/project',
        env: { NODE_ENV: 'test' },
        selection: { providers: {}, extensions: [] },
        mode: 'dev',
      },
      [],
    );
    expect(runtime.durable!.provider.runner).toBe('process'); // never auto-selected (R3)
    expect(runtime.durable!.source).toBe('process-default');
  });

  it('a blank RIVET_TOKEN ⇒ ABSENT — typed not-provisioned, never an empty credential (R5)', async () => {
    const fake = makeFakeRivet();
    let sawToken: string | undefined;
    const p = createRivetDurableProvider({
      endpoint: 'rivet.internal.example:8080',
      env: { [RIVET_TOKEN_NAME]: '   ' }, // whitespace = blank = absent
      surface: async (_endpoint, token) => {
        sawToken = token;
        return fake.surface;
      },
    });
    await expect(p.start({ kind: 'task', ref: 'p' })).rejects.toMatchObject({
      reason: 'not-provisioned',
      runner: 'rivet',
    });
    expect(sawToken).toBeUndefined(); // the loader never ran — no empty token ever on the wire
  });

  it('a missing endpoint is a NON-SECRET config error, distinct from an absent secret (R5)', async () => {
    const p = createRivetDurableProvider({ env: goodEnv, surface: async () => makeFakeRivet().surface });
    const err = await p.start({ kind: 'task', ref: 'p' }).then(
      () => undefined,
      (e: unknown) => e as Error,
    );
    expect(err).toMatchObject({ reason: 'not-provisioned' });
    expect(err!.message).toMatch(/runners\.rivet\.endpoint/);
    expect(err!.message).toMatch(/NOT a secret/);
    expect(err!.message).not.toMatch(/RIVET_TOKEN/); // distinct from the absent-secret message
  });

  it('an ABSENT SDK ⇒ the same typed not-provisioned state (never an import crash)', async () => {
    const p = createRivetDurableProvider({
      endpoint: 'rivet.internal.example:8080',
      env: goodEnv,
      surface: async () => undefined, // the loader reports the SDK missing
    });
    await expect(p.attach('some-job')).rejects.toMatchObject({ reason: 'not-provisioned' });
  });

  it('the endpoint config reader accepts only a non-blank runners.rivet.endpoint string', () => {
    expect(rivetEndpointFromConfig({ runners: { rivet: { endpoint: ' rivet.example:8080 ' } } })).toBe(
      'rivet.example:8080',
    );
    expect(rivetEndpointFromConfig({ runners: { rivet: { endpoint: '' } } })).toBeUndefined();
    expect(rivetEndpointFromConfig({ runners: {} })).toBeUndefined();
    expect(rivetEndpointFromConfig(undefined)).toBeUndefined();
  });
});

describe('the standalone channel adapter (R4/R6)', () => {
  it('exposes an optional publishUrl ONLY when a hosted deployment binds one', () => {
    const conn: RivetActorConnection = {
      send: () => {},
      onMessage: () => () => {},
      onClose: () => () => {},
    };
    expect(adaptRivetConnectionToChannel('id', conn).publishUrl).toBeUndefined();
    expect(adaptRivetConnectionToChannel('id', conn, 'https://publish.example/id').publishUrl).toBe(
      'https://publish.example/id',
    );
  });
});
