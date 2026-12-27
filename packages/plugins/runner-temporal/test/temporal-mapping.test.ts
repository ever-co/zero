/**
 * The Temporal workflow→job mapping over a FAKE client surface (055 T041; contracts/
 * runner-temporal.ts T3/T4/T5/T6; FR-007a; NFR-001/NFR-005/NFR-006).
 * @ever-zero/plugin-runner-temporal · test/temporal-mapping.test.ts
 *
 * Covers: start→workflow.start(jobWorkflow,{taskQueue,workflowId,args:[spec]}); status→describe()
 * →WorkflowExecutionStatus→DurableJobState translation; attach→a DurableChannel whose BYTE
 * transport is BOUND TO THE HOST RELAY (`publishUrl` = the relay publish endpoint — the KEY
 * NUANCE) and whose uplink `send` rides SIGNALS (`handle.signal('input', …)`) — NOT a raw relay
 * URL field; end→terminate (hard) / cancel (graceful); OPT-IN (unselected ⇒ `process` wins a REAL
 * kernel boot); a blank TEMPORAL_API_KEY ⇒ ABSENT (typed not-provisioned, never an empty
 * credential — with the local no-TLS dev-server escape hatch); the non-secret address/namespace
 * come from ever.yml config; the structural TemporalClientSurface typechecks with @temporalio/*
 * ABSENT (this whole suite runs SDK-free); downlink relay frames are carried, never executed.
 */

import { describe, it, expect } from 'vitest';
import type { DurableEndedReason, DurableMessage } from '@ever-zero/core';
import { bootFromPlugins } from '@ever-zero/kernel';
import {
  adaptTemporalToChannel,
  createTemporalDurableProvider,
  durableStateOfWorkflowStatus,
  endedReasonOfWorkflowStatus,
  temporalOptionsFromConfig,
  TEMPORAL_API_KEY_NAME,
  TEMPORAL_CONTROL_SIGNAL,
  TEMPORAL_INPUT_SIGNAL,
  TEMPORAL_JOB_WORKFLOW,
  type TemporalBoundChannel,
  type TemporalClientSurface,
  type TemporalWorkflowHandle,
} from '../src/index.js';

/** A FAKE @temporalio/client — records starts/signals/terminations; no SDK anywhere. */
function makeFakeTemporal() {
  const calls: string[] = [];
  const workflows = new Map<string, FakeHandle>();

  class FakeHandle implements TemporalWorkflowHandle {
    readonly workflowId: string;
    readonly args: readonly unknown[];
    statusName = 'RUNNING';
    readonly signals: Array<{ name: string; args: readonly unknown[] }> = [];
    terminatedWith: string | undefined;
    cancelled = false;
    constructor(workflowId: string, args: readonly unknown[]) {
      this.workflowId = workflowId;
      this.args = args;
    }
    async describe(): Promise<{ status?: { name?: string } }> {
      calls.push(`describe:${this.workflowId}`);
      return { status: { name: this.statusName } };
    }
    async signal(signalName: string, ...args: readonly unknown[]): Promise<void> {
      calls.push(`signal:${this.workflowId}:${signalName}`);
      this.signals.push({ name: signalName, args });
    }
    async query<T = unknown>(): Promise<T> {
      return undefined as T;
    }
    async terminate(reason?: string): Promise<void> {
      calls.push(`terminate:${this.workflowId}:${reason ?? ''}`);
      this.terminatedWith = reason ?? '';
      this.statusName = 'TERMINATED';
    }
    async cancel(): Promise<void> {
      calls.push(`cancel:${this.workflowId}`);
      this.cancelled = true;
      this.statusName = 'CANCELED';
    }
  }

  const surface: TemporalClientSurface = {
    workflow: {
      async start(workflowType, opts) {
        calls.push(`start:${workflowType}:${opts.taskQueue}:${opts.workflowId}`);
        const handle = new FakeHandle(opts.workflowId, opts.args ?? []);
        workflows.set(opts.workflowId, handle);
        return handle;
      },
      getHandle(workflowId) {
        calls.push(`getHandle:${workflowId}`);
        const existing = workflows.get(workflowId);
        if (existing !== undefined) return existing;
        const handle = new FakeHandle(workflowId, []);
        workflows.set(workflowId, handle);
        return handle;
      },
    },
  };
  return { surface, calls, workflows };
}

const goodEnv = { [TEMPORAL_API_KEY_NAME]: 'tmprl-test-key' };
const RELAY = 'https://relay.example/publish';

function provider(fake = makeFakeTemporal(), overrides: Record<string, unknown> = {}) {
  return {
    fake,
    provider: createTemporalDurableProvider({
      address: 'temporal.internal.example:7233',
      namespace: 'ever-ns',
      taskQueue: 'ever-queue',
      relayPublishUrl: RELAY,
      env: goodEnv,
      client: async () => fake.surface,
      channel: { closePollMs: 0 }, // tests drive close explicitly — no timers
      ...overrides,
    }),
  };
}

describe('the workflow→job mapping (T4)', () => {
  it('start → workflow.start(jobWorkflow, { taskQueue, workflowId, args:[spec] })', async () => {
    const { fake, provider: p } = provider();
    const spec = {
      kind: 'console' as const,
      ref: 'proj',
      payload: { cols: 80 },
      dataRepo: { host: 'github' as const, owner: 'acme', name: 'site' },
    };
    const handle = await p.start(spec);
    expect(handle.runner).toBe('temporal');
    expect(fake.calls[0]).toBe(`start:${TEMPORAL_JOB_WORKFLOW}:ever-queue:${handle.id}`);
    expect(fake.workflows.get(handle.id)!.args).toEqual([spec]); // the content-free spec rides as the arg
  });

  it('status → describe() → WorkflowExecutionStatus → DurableJobState (+ readiness)', async () => {
    const { fake, provider: p } = provider();
    const handle = await p.start({ kind: 'rebake', ref: 'p' });
    const wf = fake.workflows.get(handle.id)!;
    wf.statusName = 'RUNNING';
    const running = await p.status(handle.id);
    expect(running.state).toBe('running');
    expect(running.ready).toBe(true);
    wf.statusName = 'COMPLETED';
    const done = await p.status(handle.id);
    expect(done.state).toBe('ended');
    expect(done.endedReason).toBe('completed');
    wf.statusName = 'FAILED';
    expect((await p.status(handle.id)).endedReason).toBe('crashed');
    wf.statusName = 'TERMINATED';
    expect((await p.status(handle.id)).endedReason).toBe('closed');
  });

  it('the status translation is total and defensive (NFR-007 — no invented terminal states)', () => {
    expect(durableStateOfWorkflowStatus('RUNNING')).toBe('running');
    expect(durableStateOfWorkflowStatus('CONTINUED_AS_NEW')).toBe('running');
    expect(durableStateOfWorkflowStatus(undefined)).toBe('starting');
    expect(durableStateOfWorkflowStatus('TIMED_OUT')).toBe('ended');
    expect(endedReasonOfWorkflowStatus('RUNNING')).toBeUndefined();
    expect(endedReasonOfWorkflowStatus('CANCELLED')).toBe('closed');
  });

  it('attach → the relay-bound channel: publishUrl = the relay publish endpoint (the KEY NUANCE)', async () => {
    const { provider: p } = provider();
    const handle = await p.start({ kind: 'console', ref: 'p' });
    const channel = await p.attach(handle.id);
    expect(channel.bidirectional).toBe(true);
    // The byte transport binds to the HOST relay through the channel's OPTIONAL publishUrl — the
    // relay URL is a BINDING of the transport-agnostic channel, never a widened core field (T4).
    expect(channel.publishUrl).toBe(RELAY);
    expect(Object.keys(channel)).not.toContain('relayUrl'); // the platform field never leaks in
  });

  it("uplink send rides SIGNALS: bytes → 'input', events → 'control' (stdin-via-Signals)", async () => {
    const { fake, provider: p } = provider();
    const handle = await p.start({ kind: 'console', ref: 'p' });
    const channel = await p.attach(handle.id);
    const wf = fake.workflows.get(handle.id)!;
    const stdin = new TextEncoder().encode('ls\n');
    channel.send({ kind: 'bytes', data: stdin });
    channel.send({ kind: 'event', name: 'resize', data: { cols: 120, rows: 40 } });
    await new Promise((r) => setTimeout(r, 0)); // signals are fire-and-forget async
    expect(wf.signals).toEqual([
      { name: TEMPORAL_INPUT_SIGNAL, args: [stdin] },
      { name: TEMPORAL_CONTROL_SIGNAL, args: [{ name: 'resize', data: { cols: 120, rows: 40 } }] },
    ]);
  });

  it('downlink relay frames are CARRIED to subscribers verbatim, never executed (T6)', async () => {
    const { provider: p } = provider();
    const handle = await p.start({ kind: 'console', ref: 'p' });
    const channel = (await p.attach(handle.id)) as TemporalBoundChannel;
    const seen: DurableMessage[] = [];
    channel.onMessage((m) => seen.push(m));
    let executed = false;
    (globalThis as Record<string, unknown>)['__temporalMarker'] = () => {
      executed = true;
    };
    const codeShaped = new TextEncoder().encode('__temporalMarker()');
    channel.deliver({ kind: 'bytes', data: codeShaped }); // the host relay leg hands frames in
    expect(seen).toEqual([{ kind: 'bytes', data: codeShaped }]); // verbatim
    expect(executed).toBe(false); // never executed — output stays Untrusted until §58
    delete (globalThis as Record<string, unknown>)['__temporalMarker'];
  });

  it('end → terminate for crashed/closed (hard), cancel for completed (graceful)', async () => {
    const { fake, provider: p } = provider();
    const hard = await p.start({ kind: 'task', ref: 'hard' });
    await p.end(hard.id, 'closed');
    expect(fake.workflows.get(hard.id)!.terminatedWith).toBe('closed');
    const graceful = await p.start({ kind: 'task', ref: 'soft' });
    await p.end(graceful.id, 'completed');
    expect(fake.workflows.get(graceful.id)!.cancelled).toBe(true);
  });

  it('onClose fires once from the Workflow terminal status (the describe-driven close)', async () => {
    const { fake, provider: p } = provider();
    const handle = await p.start({ kind: 'console', ref: 'p' });
    const channel = (await p.attach(handle.id)) as TemporalBoundChannel;
    const reasons: DurableEndedReason[] = [];
    channel.onClose((r) => reasons.push(r));
    fake.workflows.get(handle.id)!.statusName = 'COMPLETED';
    channel.notifyClosed('completed'); // the host wiring (or the poll) observed the terminal status
    channel.notifyClosed('crashed'); // second notify is a no-op — the FIRST reason stands
    expect(reasons).toEqual(['completed']);
  });
});

describe('opt-in + provisioning (T3/T5; NFR-005/NFR-006)', () => {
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
    expect(runtime.durable!.provider.runner).toBe('process'); // never auto-selected (T3)
  });

  it('a blank TEMPORAL_API_KEY ⇒ ABSENT — typed not-provisioned, never an empty credential', async () => {
    const fake = makeFakeTemporal();
    let sawApiKey: string | undefined | 'never-called' = 'never-called';
    const p = createTemporalDurableProvider({
      address: 'temporal.internal.example:7233',
      relayPublishUrl: RELAY,
      env: { [TEMPORAL_API_KEY_NAME]: '   ' }, // whitespace = blank = absent
      client: async ({ apiKey }) => {
        sawApiKey = apiKey;
        return fake.surface;
      },
    });
    await expect(p.start({ kind: 'task', ref: 'p' })).rejects.toMatchObject({
      reason: 'not-provisioned',
      runner: 'temporal',
    });
    expect(sawApiKey).toBe('never-called'); // the loader never ran — no empty credential on the wire
  });

  it('a local no-TLS dev server needs NO credential (allowInsecure) — but stays opt-in', async () => {
    const fake = makeFakeTemporal();
    let sawApiKey: string | undefined = 'sentinel' as string | undefined;
    const p = createTemporalDurableProvider({
      address: 'localhost:7233',
      relayPublishUrl: RELAY,
      allowInsecure: true, // the `temporal server start-dev` case
      env: {},
      client: async ({ apiKey }) => {
        sawApiKey = apiKey;
        return fake.surface;
      },
    });
    const handle = await p.start({ kind: 'task', ref: 'dev' });
    expect(handle.runner).toBe('temporal');
    expect(sawApiKey).toBeUndefined(); // connected WITHOUT a credential — never an empty one
  });

  it('a missing address is a NON-SECRET config error, distinct from an absent secret (T5)', async () => {
    const p = createTemporalDurableProvider({ relayPublishUrl: RELAY, env: goodEnv });
    const err = await p.start({ kind: 'task', ref: 'p' }).then(
      () => undefined,
      (e: unknown) => e as Error,
    );
    expect(err).toMatchObject({ reason: 'not-provisioned' });
    expect(err!.message).toMatch(/runners\.temporal\.address/);
    expect(err!.message).toMatch(/NOT a secret/);
    expect(err!.message).not.toMatch(/TEMPORAL_API_KEY/);
  });

  it('attach without a relay binding is a typed error — the byte transport HAS no other binding', async () => {
    const fake = makeFakeTemporal();
    const p = createTemporalDurableProvider({
      address: 'temporal.internal.example:7233',
      env: goodEnv,
      client: async () => fake.surface,
    });
    const handle = await p.start({ kind: 'console', ref: 'p' });
    await expect(p.attach(handle.id)).rejects.toMatchObject({ reason: 'not-provisioned' });
  });

  it('the non-secret runners.temporal.* options come from ever.yml config (T2)', () => {
    expect(
      temporalOptionsFromConfig({
        runners: {
          temporal: {
            address: ' temporal.example:7233 ',
            namespace: 'prod',
            taskQueue: 'jobs',
            relayPublishUrl: 'https://relay.example/publish',
            allowInsecure: true,
          },
        },
      }),
    ).toEqual({
      address: 'temporal.example:7233',
      namespace: 'prod',
      taskQueue: 'jobs',
      relayPublishUrl: 'https://relay.example/publish',
      allowInsecure: true,
    });
    expect(temporalOptionsFromConfig({})).toEqual({});
    expect(temporalOptionsFromConfig(undefined)).toEqual({});
  });
});

describe('the standalone channel adapter (T4)', () => {
  it('requires the relay publish URL — a hosted workflow channel has no other byte binding', () => {
    const handle = makeFakeTemporal().surface.workflow.getHandle('wf-1');
    expect(() => adaptTemporalToChannel('wf-1', handle, '')).toThrow(/relayPublishUrl/);
    const channel = adaptTemporalToChannel('wf-1', handle, RELAY, { closePollMs: 0 });
    expect(channel.publishUrl).toBe(RELAY);
    channel.dispose();
  });
});
