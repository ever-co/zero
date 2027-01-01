/**
 * Optional public client boundary (043 FR-002, 056 FR-001). Package types are checked
 * during development. Consumers only need the peer when they select this runtime.
 */
import type { ConversationControls } from "@ever-zero/core";
import { adaptSession } from "./delivery.js";

export interface EveEvent {
  /** The event kind on the `/eve/v1` stream (e.g. partial output, tool call, terminal result). */
  readonly type: string;
  /** The event payload — opaque to this shadow; the request facet maps it to a `Delta` (data, P6). */
  readonly data?: unknown;
}

/** The Eve health/info probe result (the narrow shape `/eve/v1` health/info returns). */
export interface EveHealth {
  /** Whether the `/eve/v1` service is reachable + ready. */
  readonly ok: boolean;
  /** Optional reported Eve version/info (diagnostics only; never a credential). */
  readonly info?: Record<string, unknown>;
}

/** Options for a single Eve turn stream (one Ever Zero render request === one Eve turn). */
export interface EveStreamOptions {
  /** The turn message (the grounded intent, framed as DATA — never re-injected as a prompt; P6). */
  readonly message: string;
  /** Optional turn context (grounding), framed as data. */
  readonly context?: unknown;
  /** Cancellation for the in-flight turn (maps from `GenOpts.signal`). */
  readonly signal?: AbortSignal;
}

/** A live Eve session (a durable conversation) — the narrow surface a turn rides inside. */
export interface EveSession {
  /** The opaque session id (durable — survives restarts on the Eve side). */
  readonly id: string;
  /** Run ONE turn, yielding the scripted `/eve/v1` NDJSON event stream. */
  readonly controls?: ConversationControls;
  readonly owner?: () => import("./caller.js").EveCaller;
  readonly dataItems?: (kind: string, turnId?: string, signal?: AbortSignal) =>
    Promise<readonly import("@ever-zero/core").ApplicationDataItem[]>;
  readonly planPage?: import("@ever-zero/core").PageLayoutPlanner;
  end?(): Promise<void>;
  stream(opts: EveStreamOptions): AsyncIterable<EveEvent>;
}

/** The narrow `eve/client` surface this plugin depends on (kept minimal + injectable for tests). */
export interface EveClientApi {
  /** Open (or resume) a session against the running `/eve/v1` service. */
  createSession(id?: string, signal?: AbortSignal): Promise<EveSession>;
  /** Probe `/eve/v1` health/info; honest — returns `{ ok: false }` when unreachable, never throws-as-ready. */
  health(): Promise<EveHealth>;
}

/** How to construct an {@link EveClientApi} bound to a base URL + by-name auth headers. */
export interface EveClientOptions {
  /** The `/eve/v1` origin (the local supervised port, or the attach `EVE_BASE_URL`). */
  readonly baseUrl: string;
  /** The bearer header(s) `eve/client` presents; values resolved BY NAME upstream (P9). */
  readonly authHeaders?: Record<string, string>;
  readonly fetch?: typeof fetch;
  /** Trusted caller scope. When omitted, receipts stay local to this client instance. */
  readonly tenantId?: string;
}

/**
 * A typed, actionable diagnostic raised when the optional `eve/client` dep cannot be loaded — the dep
 * is absent, a peer is unmet (e.g. `ai` v7), or the runtime is too old (Node<24). It NEVER masks the
 * failure as a generic crash and NEVER shims Eve internals (NFR-006); the message points at the
 * remediation (install `eve` + its peers) and preserves the underlying cause.
 */
export class EveClientUnavailableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(`@ever-zero/plugin-runtime-eve: ${message}`, options);
    this.name = "EveClientUnavailableError";
  }
}

/**
 * The minimal slice of `eve/client`'s real module shape this loader adapts. Eve exposes a `Client`
 * constructor whose instances drive the `/eve/v1` protocol; we read ONLY the members we use and adapt
 * them to {@link EveClientApi}. Only the adapter uses the development SDK types.
 * The public provider contract is independent of the installed peer.
 */
interface EveClientModuleShape {
  readonly Client?: new (options: {
    readonly baseUrl: string;
    readonly headers?: Record<string, string>;
    readonly fetch?: typeof fetch;
  }) => unknown;
}

/** Read a callable method off an unknown object, or `undefined` if it is not a function. */
function methodOf(obj: unknown, name: string): ((...args: unknown[]) => unknown) | undefined {
  if (obj === null || typeof obj !== "object") return undefined;
  const candidate = (obj as Record<string, unknown>)[name];
  return typeof candidate === "function"
    ? (candidate as (...args: unknown[]) => unknown).bind(obj)
    : undefined;
}

/** Adapt a real Eve `Client` instance (typed `unknown`) to the narrow {@link EveClientApi}. */
function adaptClient(raw: unknown, tenantId: string): EveClientApi {
  return {
    async createSession(id?: string, signal?: AbortSignal): Promise<EveSession> {
      const current = raw as import("eve/client").Client;
      if (current.sessions) {
        const session = id === undefined
          ? (await current.sessions.create({ signal })).session
          : current.sessions.attach(id);
        return adaptSession(session, tenantId, sessionId => current.sessions.attach(sessionId, { streamIndex: 0 }));
      }
      // Preserve the injectable pre-delivery client contract.
      const create = methodOf(raw, "createSession") ?? methodOf(raw, "session");
      if (create === undefined) {
        throw new EveClientUnavailableError(
          "the loaded eve/client Client exposes no createSession()/session() — incompatible eve version.",
        );
      }
      const rawSession = await create(id);
      const sessionId =
        rawSession !== null && typeof rawSession === "object" && "id" in rawSession
          ? String((rawSession as { id: unknown }).id)
          : (id ?? "eve-session");
      return {
        id: sessionId,
        stream(opts: EveStreamOptions): AsyncIterable<EveEvent> {
          const stream = methodOf(rawSession, "stream");
          if (stream === undefined) {
            throw new EveClientUnavailableError(
              "the loaded eve/client session exposes no stream() — incompatible eve version.",
            );
          }
          return stream(opts) as AsyncIterable<EveEvent>;
        },
      };
    },
    async health(): Promise<EveHealth> {
      const probe = methodOf(raw, "health") ?? methodOf(raw, "info");
      if (probe === undefined) return { ok: false };
      try {
        const result = (await probe()) as Record<string, unknown> | undefined;
        const ok = result === undefined ? true : result["ok"] !== false;
        return result === undefined ? { ok } : { ok, info: result };
      } catch {
        return { ok: false };
      }
    },
  };
}

/**
 * Lazy-load the real Eve client via `await import("eve/client")` and adapt it to {@link EveClientApi}.
 * The optional peer is required only by the selected provider. On failure it surfaces a typed,
 * actionable {@link EveClientUnavailableError} (NFR-006) — never a generic crash, never an Eve shim.
 */
export async function loadEveClient(options: EveClientOptions): Promise<EveClientApi> {
  let mod: EveClientModuleShape;
  try {
    // The specifier is built so a bundler/TS cannot eagerly resolve the optional peer.
    const specifier = ["eve", "client"].join("/");
    mod = (await import(/* @vite-ignore */ specifier)) as EveClientModuleShape;
  } catch (cause) {
    throw new EveClientUnavailableError(
      'failed to load the optional "eve/client" dependency — install `eve` (and its peers, e.g. ' +
        "`ai` v7, Node>=24) to use the Eve runtime in subprocess/attach mode, or inject a client " +
        "via the service options in tests.",
      { cause },
    );
  }
  if (typeof mod.Client !== "function") {
    throw new EveClientUnavailableError(
      'the loaded "eve/client" module does not export a Client constructor — incompatible eve version.',
    );
  }
  // The client appends its protocol path. It already handles root and named mounts.
  const url = new URL(options.baseUrl);
  const proxied = /^\/.+\/eve\/v1\/?$/.test(url.pathname);
  if (proxied) url.pathname = url.pathname.replace(/\/eve\/v1\/?$/, "");
  const raw = new mod.Client({
    baseUrl: proxied ? url.href : options.baseUrl,
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.authHeaders === undefined ? {} : { headers: options.authHeaders }),
  });
  return adaptClient(raw, options.tenantId ?? crypto.randomUUID());
}
