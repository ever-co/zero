/**
 * `RuntimeProvider` / `AgentRuntime` — the PRIMARY runtime attachment seam (035-runtime-provider).
 * @ever-zero/core · packages/core/src/runtime/runtime-provider.ts
 *
 * Role: mints the rich, native runtime seam as the PRIMARY runtime attachment
 *   point — lifecycle (boot/attach/teardown), durable sessions, inbound channels, and schedules.
 *   `AgentProvider` (002/007, generate/stream → validated `Output`) is the runtime's REQUEST-PATH
 *   FACET, obtained via `requestFacet()` — NOT the attachment point. The native Ever Zero runtime is the
 *   default; additional runtimes are opt-in plugins selected by token in `ever.yml` (`runtime:`),
 *   resolved once at boot under least privilege, secrets by name.
 *
 * FR/CON: FR-001 (the primary seam), FR-002/FR-003 (`AgentProvider` is the request-path facet via
 *   `requestFacet()`), FR-005 (sessions), FR-006 (channels), FR-007 (schedules), FR-008/CON-002
 *   (materialization hand-off — declare artifacts, never generate here), FR-009/NFR-008 (lifecycle
 *   determinism + idempotent teardown), FR-011/NFR-002 (least-privilege `needs`, secrets by name),
 *   FR-012 (observability span sink), FR-013 (honest capabilities), FR-014 (output stays Untrusted),
 *   FR-016 (declarative `runtime:` selection), NFR-005 (vendor/runtime-agnostic — no guest edge).
 *
 * Constitution: P2 (the Agent is the request handler; the runtime is a swappable FIELD), P8
 *   (everything is a swappable plugin except the fixed substrate), P9 (selected by token, resolved
 *   once at boot under least privilege, secrets by name), P1 (facts not code — a code-shaped runtime
 *   hands off to materialization), P6 (runtime output stays Untrusted until the §58 gate clears it).
 *
 * Vendored from docs/specs/035-runtime-provider/contracts/runtime-provider.ts. The contract file's
 * "Reused, already-real types" + "Opaque placeholders" blocks are STRIPPED here: the real
 * `AgentProvider`/`Output`/`Untrusted` are imported from @ever-zero/core, not redefined (Principle 12).
 */

import type { AgentProvider } from "../agent/agent-provider.js";
import type {
  RuntimeCapabilities,
  CapabilityState,
} from "./capabilities.js";
import type { Session, SessionFacet } from "./session.js";
import type {
  ArtifactTarget,
  RequiredArtifactsManifest,
} from "./artifacts.js";

// Re-export the composed facet types so a single import of this module is self-contained for a
// runtime author (the surface mirrors the contract file). These live in sibling modules so the
// independent core modules (capabilities/session/artifacts) stay focused.
export type { RuntimeCapabilities, CapabilityState } from "./capabilities.js";
export type { Session, SessionFacet } from "./session.js";
export type {
  ArtifactTarget,
  RequiredArtifact,
  RequiredArtifactsManifest,
  RuntimeArtifactStatus,
} from "./artifacts.js";
export { runtimeArtifactStatus } from "./artifacts.js";

/**
 * The handle returned by `boot`. `kind` distinguishes the integration mechanism GENERICALLY,
 * without naming any product (FR-009):
 *   - `in-process`: the engine runs inside this Node process.
 *   - `service`:    the engine is a separate HTTP service, driven over `baseUrl`.
 *   - `loader`:     the engine assembles one prompt from files and calls a model in-process.
 */
export interface RuntimeHandle {
  readonly kind: "in-process" | "service" | "loader";
  /** Set only for `service` engines (the base URL the host drives). */
  readonly baseUrl?: string;
}

/**
 * A structural-span sink the runtime contributes to (FR-012; mirrors 007 observability). Kept as a
 * loose structural shape so @ever-zero/core takes on no observability vendor edge (NFR-005).
 */
export interface SpanSink {
  emit(name: string, attrs?: Record<string, unknown>): void;
}

/** Boot-time context the kernel passes to `boot`: merged config + a by-name secret accessor. */
export interface RuntimeCtx {
  /** Merged, deep-waterfall options for this runtime (the `runtime:` options block). */
  readonly options: Record<string, unknown>;
  /** Resolve a secret by NAME (P9) — the value is never present in `ever.yml` (FR-011, NFR-002). */
  readonly secret: (name: string) => string | undefined;
  /** Structural observability sink the runtime contributes spans to (FR-012). */
  readonly trace?: SpanSink;
}

// ---------------------------------------------------------------------------
// FR-006 / FR-007 — channels (inbound) and schedules (time-triggered) facets.
// ---------------------------------------------------------------------------

export type InboundVerb = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "WS";

export interface ChannelDescriptor {
  readonly name: string;
  readonly verbs: readonly InboundVerb[];
}

/**
 * Inbound messaging a runtime MAY expose. These bridge onto Ever Zero's native channel seam where it
 * exists; until then a runtime may serve them through this facet. The native runtime has NO inbound
 * channels today (FR-006).
 *
 * TODO(035 CL-4): channels/schedules bridge ownership — bridge onto the native `ChannelProviderRef`/
 *   schedule seam where it exists, else serve directly through this facet until those seams land
 *   (working assumption; research.md CL-4).
 */
export interface ChannelFacet {
  /** Channels this runtime exposes, each with its inbound verb(s). */
  list(): readonly ChannelDescriptor[];
}

export interface ScheduleDescriptor {
  readonly name: string;
  readonly cron: string;
  /** Named calendar zone when declared. Omission uses the provider's default. */
  readonly timezone?: string;
}

/** Time-triggered work a runtime MAY expose; bridged onto Ever Zero's schedule mechanism (FR-007). */
export interface ScheduleFacet {
  list(): readonly ScheduleDescriptor[];
}

// ---------------------------------------------------------------------------
// FR-001 / FR-005 / FR-013 — the RuntimeProvider contract (the primary seam).
// ---------------------------------------------------------------------------

/**
 * What an `AgentRuntimeRef` implementation satisfies — the PRIMARY runtime attachment point
 * (FR-001). It owns a lifecycle, yields the request-path facet, and may expose optional, HONEST
 * facets (sessions/channels/schedules). The model/runtime is a swappable field of the application,
 * not the handler (P2).
 */
export interface RuntimeProvider {
  /** Honest, introspectable record of which facets this runtime provides (FR-013). */
  readonly capabilities: RuntimeCapabilities;

  /** Start/connect the engine; runs at the kernel boot/`server:setup` phase (FR-009). */
  boot(ctx: RuntimeCtx): Promise<RuntimeHandle>;
  /** Wire optional facets (channels/schedules) onto a booted handle (FR-006, FR-007, FR-009). */
  attach(h: RuntimeHandle): Promise<void>;
  /** Tear down the engine; idempotent, safe to call once at `teardown` (FR-009, NFR-008). */
  teardown(h: RuntimeHandle): Promise<void>;

  /**
   * Obtain the request-path facet — an `AgentProvider`-shaped capability for one render turn. For
   * the native runtime this returns the EXISTING default `AgentProvider` (007) unchanged, so the
   * hot path is byte-identical (FR-002, FR-003, NFR-001). The request pipeline (003) calls this; it
   * never knows which runtime produced the facet.
   */
  requestFacet(h: RuntimeHandle): AgentProvider;

  /** Durable conversations — present iff `capabilities.sessions.provided` (FR-005). */
  sessions?: SessionFacet;
  /** Inbound messaging — present iff `capabilities.channels.provided` (FR-006). */
  channels?: ChannelFacet;
  /** Time-triggered work — present iff `capabilities.schedules.provided` (FR-007). */
  schedules?: ScheduleFacet;

  /**
   * For a code-shaped runtime: the artifacts it needs. The seam HANDS OFF production to the
   * materialization layer (sibling feature) — it never generates code here (FR-008, CON-002).
   */
  requiredArtifacts?(target: ArtifactTarget): RequiredArtifactsManifest;
}

/** `AgentRuntime` is an alias of the contract surface (the token-facing name). */
export type AgentRuntime = RuntimeProvider;

// ---------------------------------------------------------------------------
// FR-016 — declarative runtime selection (the `ever.yml runtime:` shape).
// ---------------------------------------------------------------------------

/**
 * The declarative selection of the active runtime: a token (matched against a plugin's name tokens)
 * plus an optional runtime-scoped options block. Reaches the kernel through the existing
 * declarative-selection waterfall — the kernel never opens `ever.yml` itself; secrets are referenced
 * by NAME only (FR-016, P1, P9). Omit it entirely → the native runtime wins (FR-010).
 */
export interface RuntimeSelection {
  /** The runtime token (e.g. `@ever-zero/plugin-runtime-<x>` / `ever-plugin-runtime-<x>` / `<x>`). */
  readonly token: string;
  /** Optional runtime-scoped options threaded to the runtime at boot. */
  readonly options?: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// FR-011 / NFR-002 — least-privilege resource declaration (the kernel `needs`).
// ---------------------------------------------------------------------------

export interface FsGrant {
  path: string;
  mode: "ro" | "rw";
}

/**
 * The least-privilege resources a runtime plugin declares; the kernel grants ONLY these (P9,
 * FR-011). Every field defaults to the empty/most-restricted set (allow-list, not deny-list).
 * Secret NAMES must be resolvable by the secrets provider; a blank credential is treated as ABSENT,
 * never sent as an empty token (NFR-002).
 */
export interface RuntimeNeeds {
  /** Egress hosts the runtime may reach; default `[]` (deny-all). */
  network?: readonly string[];
  /** Secret NAMES it may read, resolved by name through the secrets provider. */
  secrets?: readonly string[];
  /** Path globs + mode it may write; default: the data repo is read-only. */
  filesystem?: readonly FsGrant[];
}
