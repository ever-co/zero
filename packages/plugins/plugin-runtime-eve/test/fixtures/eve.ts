/**
 * @ever-zero/plugin-runtime-eve · test/fixtures/eve.ts — the creds-free seam fakes (T004).
 *
 * Role: the SCRIPTED, offline, creds-free fixtures the whole suite reuses (NFR-009):
 *   - a FAKE {@link EveClientApi} — a narrow `eve/client` stand-in that emits a scripted `/eve/v1`
 *     NDJSON event stream + a health/info response, WITHOUT `eve` installed (the package compiles +
 *     the suite runs green offline);
 *   - a LOOPBACK Eve service handle (an {@link EveServiceSupervisor} backed by the fake client; no
 *     real `eve start`);
 *   - a recording {@link SpanSink} (asserts no secret leaks into a span);
 *   - by-NAME `fakeSecret` handles (model cred, channel token, route bearer);
 *   - a `fakeEveSelection` / `fakeEveOptions` (`runtime: eve` + the `eve:` options block).
 *
 * These are SCRIPTED FAKES of the EXTERNAL seams the plugin consumes — NOT mocks of the seam under
 * build (EveRuntime/its facets). The fake implements the package's narrow LOCAL type-shadow
 * {@link EveClientApi}; it never imports `eve`.
 */

import type { SpanSink } from "@ever-zero/core";
import type { EveServiceSupervisor } from "../../src/contract.js";
import type {
  EveClientApi,
  EveEvent,
  EveHealth,
  EveSession,
  EveStreamOptions,
} from "../../src/service/eve-client.js";

// ---------------------------------------------------------------------------
// Scripted /eve/v1 NDJSON stream.
// ---------------------------------------------------------------------------

/** The default scripted `/eve/v1` turn stream: two partials, one tool-call, one terminal result. */
export const SCRIPTED_EVE_EVENTS: readonly EveEvent[] = Object.freeze([
  { type: "partial", data: { patch: { plan: { type: "fragment", props: {} } } } },
  { type: "tool-call", data: { name: "search" } },
  { type: "partial", data: { patch: { plan: { type: "fragment", props: { ready: true } } } } },
  {
    type: "result",
    data: {
      plan: { type: "page", props: { title: "ok" }, children: [] },
    },
  },
]);

/** Build an async-iterable over a scripted event list (one `/eve/v1` turn). */
async function* scriptedStream(
  events: readonly EveEvent[],
  signal?: AbortSignal,
): AsyncIterable<EveEvent> {
  for (const event of events) {
    if (signal?.aborted) return;
    yield event;
  }
}

// ---------------------------------------------------------------------------
// The FAKE EveClientApi (narrow `eve/client` stand-in) + a loopback session.
// ---------------------------------------------------------------------------

/** Knobs for {@link createFakeEveClient}. */
export interface FakeEveClientOptions {
  /** Whether `health()` reports ready (default true). Set false to drive the unreachable path. */
  readonly healthy?: boolean;
  /** The scripted turn events (default {@link SCRIPTED_EVE_EVENTS}). */
  readonly events?: readonly EveEvent[];
  /** Optional reported info (diagnostics; never a credential). */
  readonly info?: Record<string, unknown>;
}

/** A FAKE {@link EveClientApi} that records calls + emits a scripted `/eve/v1` stream (creds-free). */
export interface FakeEveClient extends EveClientApi {
  /** Session ids opened via {@link EveClientApi.createSession} (assertion surface). */
  readonly openedSessions: readonly string[];
  /** Number of `health()` probes (assertion surface). */
  readonly healthChecks: number;
}

/** Construct a creds-free FAKE {@link EveClientApi} backed by a scripted `/eve/v1` stream. */
export function createFakeEveClient(options: FakeEveClientOptions = {}): FakeEveClient {
  const events = options.events ?? SCRIPTED_EVE_EVENTS;
  const healthy = options.healthy ?? true;
  const opened: string[] = [];
  let healthChecks = 0;

  const client: FakeEveClient = {
    get openedSessions(): readonly string[] {
      return opened;
    },
    get healthChecks(): number {
      return healthChecks;
    },
    async createSession(id?: string): Promise<EveSession> {
      const sessionId = id ?? `fake-session-${opened.length + 1}`;
      opened.push(sessionId);
      const session: EveSession = {
        id: sessionId,
        stream(opts: EveStreamOptions): AsyncIterable<EveEvent> {
          return scriptedStream(events, opts.signal);
        },
      };
      return session;
    },
    async health(): Promise<EveHealth> {
      healthChecks += 1;
      return options.info === undefined
        ? { ok: healthy }
        : { ok: healthy, info: options.info };
    },
  };
  return client;
}

// ---------------------------------------------------------------------------
// A loopback EveServiceSupervisor (no real `eve start`).
// ---------------------------------------------------------------------------

/** Knobs for {@link createLoopbackService}. */
export interface LoopbackServiceOptions {
  /** The reported `/eve/v1` base URL (default a fixed loopback origin). */
  readonly baseUrl?: string;
  /** By-name bearer header value (default none). */
  readonly authHeaders?: Record<string, string>;
}

/** A loopback {@link EveServiceSupervisor} that records lifecycle calls (no child, no real service). */
export interface LoopbackService extends EveServiceSupervisor {
  /** True once {@link EveServiceSupervisor.startOrAttach} has resolved. */
  readonly started: boolean;
  /** True once {@link EveServiceSupervisor.stop} has resolved. */
  readonly stopped: boolean;
}

/** Construct a loopback {@link EveServiceSupervisor} for creds-free facet/request tests. */
export function createLoopbackService(options: LoopbackServiceOptions = {}): LoopbackService {
  const baseUrl = options.baseUrl ?? "http://127.0.0.1:43117/eve/v1";
  const authHeaders = options.authHeaders ?? {};
  let started = false;
  let stopped = false;

  return {
    baseUrl,
    get started(): boolean {
      return started;
    },
    get stopped(): boolean {
      return stopped;
    },
    async startOrAttach(): Promise<void> {
      started = true;
    },
    authHeaders(): Record<string, string> {
      return { ...authHeaders };
    },
    async stop(): Promise<void> {
      stopped = true;
    },
  };
}

// ---------------------------------------------------------------------------
// A recording SpanSink (asserts no secret leaks into a span).
// ---------------------------------------------------------------------------

/** One recorded span. */
export interface RecordedSpan {
  readonly name: string;
  readonly attrs?: Record<string, unknown>;
}

/** A {@link SpanSink} that records every emitted span for assertions. */
export interface RecordingSpanSink extends SpanSink {
  readonly spans: readonly RecordedSpan[];
}

/** Construct a recording {@link SpanSink}. */
export function createRecordingSpanSink(): RecordingSpanSink {
  const spans: RecordedSpan[] = [];
  return {
    get spans(): readonly RecordedSpan[] {
      return spans;
    },
    emit(name: string, attrs?: Record<string, unknown>): void {
      spans.push(attrs === undefined ? { name } : { name, attrs });
    },
  };
}

// ---------------------------------------------------------------------------
// By-name secret handles (creds-free; values are deterministic fakes).
// ---------------------------------------------------------------------------

/** The fake secret values keyed by NAME (P9 — the suite resolves by name, never inlines). */
export const FAKE_SECRETS: Readonly<Record<string, string>> = Object.freeze({
  AI_GATEWAY_API_KEY: "fake-model-key",
  EVE_BASE_URL: "http://127.0.0.1:43117/eve/v1",
  EVE_ROUTE_AUTH_TOKEN: "fake-route-bearer",
  CHANNEL_SLACK_TOKEN: "fake-slack-token",
});

/**
 * A by-NAME secret accessor over a fake map. A name NOT present resolves to `undefined` (absent); a
 * blank/whitespace value is treated as ABSENT (mirrors the kernel contract; NFR-002).
 */
export function fakeSecret(
  overrides: Readonly<Record<string, string>> = {},
): (name: string) => string | undefined {
  const map = { ...FAKE_SECRETS, ...overrides };
  return (name: string): string | undefined => {
    const value = map[name];
    if (value === undefined) return undefined;
    return value.trim() === "" ? undefined : value;
  };
}

// ---------------------------------------------------------------------------
// A fake `runtime: eve` selection + options block.
// ---------------------------------------------------------------------------

/** The default fake `runtime.eve` options block (subprocess; just-bash; gitignored codegen dir). */
export const fakeEveOptions: Readonly<Record<string, unknown>> = Object.freeze({
  mode: "subprocess",
  sandbox: "just-bash",
  commit_generated: false,
  eveVersion: "0.0.0-fake",
  codegen: { outDir: ".ever-build/eve" },
});

/** The default fake DeclarativeSelection-shaped value (`runtime: eve` + the `eve:` options block). */
export const fakeEveSelection: { readonly token: string; readonly options: Record<string, unknown> } =
  Object.freeze({
    token: "eve",
    options: { ...fakeEveOptions },
  });
