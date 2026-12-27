/**
 * Shared 035 runtime-seam fixtures — a FAKE guest `RuntimeProvider`, a recording span sink, a
 * by-name `fakeSecret` accessor, and a `fakeRuntimeSelection` (`runtime:` token + options).
 * @ever-zero/core · packages/core/test/fixtures/runtime.ts
 *
 * Role: creds-free, vendor-free test material that exercises the runtime seam (035) WITHOUT any
 *   live runtime plugin — the kernel/runtime suites reuse these later (tasks.md T005). The fake
 *   guest declares CUSTOM capabilities + a stub `requestFacet` returning a fake `AgentProvider`
 *   that yields an `Untrusted` `Output`, so swap/capabilities/Untrusted are testable in isolation.
 *
 * FR/CON: FR-001 (the seam value), FR-002/FR-003 (requestFacet → AgentProvider), FR-013 (honest
 *   capabilities), FR-014 (Untrusted output), FR-016 (declarative selection), NFR-002 (secrets by
 *   name; blank = absent), NFR-005 (no vendor type leaks). Determinism is a feature — no creds.
 */

import type {
  AgentProvider,
  Prompt,
  GenOpts,
  Output,
  Delta,
  PlanNode,
  StandardSchema,
} from "../../src/index.js";
import { makeOutput, partial, final } from "../../src/index.js";
import type {
  RuntimeProvider,
  RuntimeHandle,
  RuntimeCtx,
  RuntimeCapabilities,
  SessionFacet,
  Session,
  ChannelFacet,
  ScheduleFacet,
  RequiredArtifactsManifest,
  RuntimeSelection,
  SpanSink,
} from "../../src/index.js";

/** A trivial always-valid StandardSchema (vendor "fake") — no validator library imported. */
export const fakeRuntimeSchema: StandardSchema<unknown> = {
  "~standard": {
    version: 1,
    vendor: "fake",
    validate: (value: unknown) => ({ value }),
  },
};

/** Build a fixed structured plan for a label so different fakes are distinguishable in tests. */
function planFor(label: string): PlanNode {
  return { type: "Probe", props: { label }, children: [] };
}

/** Build a complete (Untrusted) Output for a label. */
export function fakeRuntimeOutput(label = "guest"): Output {
  return makeOutput({ plan: planFor(label), schema: fakeRuntimeSchema });
}

/**
 * A fake request-path facet — an `AgentProvider` whose `generate`/`stream` both yield an
 * `Untrusted` `Output` (FR-014). `label` distinguishes the producing runtime in assertions.
 */
export function makeFakeRequestFacet(label = "guest"): AgentProvider {
  return {
    async generate(_p: Prompt, _o?: GenOpts): Promise<Output> {
      return fakeRuntimeOutput(label);
    },
    async *stream(_p: Prompt, _o?: GenOpts): AsyncIterable<Delta> {
      yield partial({ label });
      yield final(fakeRuntimeOutput(label));
    },
  };
}

/** A recording `SpanSink` — captures every emitted span so observability is assertable. */
export interface RecordingSpanSink extends SpanSink {
  readonly spans: ReadonlyArray<{ name: string; attrs?: Record<string, unknown> }>;
}

/** Make a recording span sink (FR-012). */
export function makeRecordingSpanSink(): RecordingSpanSink {
  const spans: Array<{ name: string; attrs?: Record<string, unknown> }> = [];
  return {
    spans,
    emit(name: string, attrs?: Record<string, unknown>): void {
      spans.push(attrs === undefined ? { name } : { name, attrs });
    },
  };
}

/**
 * A by-name secret accessor over an in-memory map (P9, NFR-002). A blank/whitespace value is
 * treated as ABSENT (returns `undefined`) — never handed back as an empty token.
 */
export function fakeSecret(
  values: Readonly<Record<string, string>> = { ANTHROPIC_API_KEY: "sk-fake-000" },
): (name: string) => string | undefined {
  return (name: string): string | undefined => {
    const raw = values[name];
    if (raw === undefined) return undefined;
    return raw.trim().length === 0 ? undefined : raw;
  };
}

/** A declarative `ever.yml` `runtime:` selection (FR-016) — token + optional options block. */
export const fakeRuntimeSelection: RuntimeSelection = {
  token: "acme",
  options: { mode: "in-process" },
};

/** Options controlling which optional facets the FAKE guest runtime declares + provides. */
export interface FakeGuestRuntimeOptions {
  /** Distinguishing label for the request-path facet / produced output. */
  readonly label?: string;
  /** Provide a durable-sessions facet (FR-005). Default false. */
  readonly sessions?: boolean;
  /** Provide an inbound-channels facet (FR-006). Default false. */
  readonly channels?: boolean;
  /** Provide a schedules facet (FR-007). Default false. */
  readonly schedules?: boolean;
  /** Declare a required-artifacts manifest, making this a CODE-shaped runtime (FR-008). */
  readonly requiredArtifacts?: RequiredArtifactsManifest;
}

/** Records lifecycle calls so idempotency / boot-once can be asserted. */
export interface FakeGuestRuntime extends RuntimeProvider {
  readonly calls: {
    boot: number;
    attach: number;
    teardown: number;
    requestFacet: number;
  };
}

/**
 * A FAKE guest `RuntimeProvider` (tasks.md T005) — declares CUSTOM capabilities (honest, FR-013),
 * a stub `requestFacet` returning a fake `AgentProvider` that yields an `Untrusted` `Output`, and
 * — when asked — durable sessions / channels / schedules / a required-artifacts manifest. No
 * vendor, no creds, no live runtime: pure objects proving the seam is satisfiable (NFR-005).
 */
export function makeFakeGuestRuntime(opts: FakeGuestRuntimeOptions = {}): FakeGuestRuntime {
  const label = opts.label ?? "guest";
  const facet = makeFakeRequestFacet(label);
  const calls = { boot: 0, attach: 0, teardown: 0, requestFacet: 0 };

  const capabilities: RuntimeCapabilities = {
    request: true,
    sessions: opts.sessions
      ? { provided: true, detail: { durable: true } }
      : { provided: false, reason: "fake guest: no sessions" },
    channels: opts.channels
      ? { provided: true }
      : { provided: false, reason: "fake guest: no channels" },
    schedules: opts.schedules
      ? { provided: true }
      : { provided: false, reason: "fake guest: no schedules" },
  };

  const sessions: SessionFacet | undefined = opts.sessions
    ? {
        async openSession(_h: RuntimeHandle, id?: string): Promise<Session> {
          return { id: id ?? "sess-1", durable: true, facet: makeFakeRequestFacet(`${label}:sess`) };
        },
        async resumeSession(_h: RuntimeHandle, id: string): Promise<Session> {
          return { id, durable: true, facet: makeFakeRequestFacet(`${label}:sess:${id}`) };
        },
        async closeSession(_s: Session): Promise<void> {
          /* no-op for the fake */
        },
      }
    : undefined;

  const channels: ChannelFacet | undefined = opts.channels
    ? { list: () => [{ name: "webhook", verbs: ["POST"] }] }
    : undefined;

  const schedules: ScheduleFacet | undefined = opts.schedules
    ? { list: () => [{ name: "nightly", cron: "0 0 * * *" }] }
    : undefined;

  const runtime: FakeGuestRuntime = {
    calls,
    capabilities,
    async boot(_ctx: RuntimeCtx): Promise<RuntimeHandle> {
      calls.boot += 1;
      return { kind: "in-process" };
    },
    async attach(_h: RuntimeHandle): Promise<void> {
      calls.attach += 1;
    },
    async teardown(_h: RuntimeHandle): Promise<void> {
      calls.teardown += 1;
    },
    requestFacet(_h: RuntimeHandle): AgentProvider {
      calls.requestFacet += 1;
      return facet;
    },
    ...(sessions ? { sessions } : {}),
    ...(channels ? { channels } : {}),
    ...(schedules ? { schedules } : {}),
    ...(opts.requiredArtifacts
      ? { requiredArtifacts: (): RequiredArtifactsManifest => opts.requiredArtifacts! }
      : {}),
  };
  return runtime;
}
