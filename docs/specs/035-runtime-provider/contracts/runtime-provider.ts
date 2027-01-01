/**
 * Contract: Runtime Provider seam — `AgentRuntimeRef` / `RuntimeProviderRef`
 *
 * Feature: 035-runtime-provider — mint the rich, native runtime seam as the
 *   PRIMARY runtime attachment point: lifecycle (boot/attach/teardown), durable sessions,
 *   inbound channels, and schedules. `AgentProvider` (generate/stream → validated Output) is the
 *   runtime's REQUEST-PATH FACET, obtained via `requestFacet()` — not the attachment point. The
 *   native Ever Zero runtime is the default; additional runtimes are opt-in plugins selected by token
 *   in `ever.yml` (`runtime:`), resolved once at boot under least privilege, secrets by name.
 *
 * 
 *
 * Constitution: P2 (the Agent is the request handler; the model/runtime is a swappable FIELD),
 *   P8 (everything is a swappable plugin except the fixed substrate — "the agent framework" is
 *   named outright), P9 (plugins selected by token in ever.yml, resolved once at boot under a
 *   least-privilege manifest, secrets by name), P1 (facts, never code — a code-shaped runtime
 *   hands off to materialization; the data repo is never required to hold code), P6 (runtime
 *   output stays Untrusted until the policy gate clears it).
 *
 * LOAD-BEARING INVARIANT: exactly ONE runtime wins per environment, and the NATIVE runtime is
 *   the DEFAULT when none is selected; selecting a guest replaces the native one without touching
 *   the core or any other plugin. The request-path facet IS the existing `AgentProvider` (002/007)
 *   — `requestFacet()` returns it unchanged, so the hot path is byte-identical for the native
 *   default — and any render `Output` it returns stays `Untrusted<…>` until the §58 policy gate
 *   clears it (the seam introduces NO path that marks runtime output trusted). A v1 plugin that
 *   provides only an `AgentProvider` keeps working, adapted by the native runtime as its host
 *   (additive, never remove).
 *
 * Illustrative TypeScript, not an implementation. Names are indicative; the shipped contract
 * lives in `@ever-zero/core` (with the token re-exported through `@ever-zero/plugin`) and is minted with
 * `defineToken<T>` like every existing ref. NATIVE phrasing only — no product names appear here.
 */

// ---------------------------------------------------------------------------
// Reused, already-real types (shown only so the seam is self-contained).
// These are NOT introduced by this feature — they live in @ever-zero/core today.
// ---------------------------------------------------------------------------

/** A grounded request to the engine. (`core/src/agent/agent-provider.ts`) */
export type Prompt = string | StructuredPrompt;
export interface StructuredPrompt {
  intent: string;
  grounding?: unknown;
}

/** Per-call generation options. (`core/src/agent/agent-provider.ts`) */
export interface GenOpts {
  model?: ModelRef;
  seed?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  providerOptions?: Record<string, unknown>;
  skills?: readonly SkillRef[];
  memory?: MemoryStore;
  tools?: ToolSet;
  stopWhen?: StopCondition;
}

/**
 * The engine's answer: a typed plan + its schema, branded `Untrusted`.
 * (`core/src/agent/output.ts`) — never execute/project without the §58 policy gate (FR-014).
 */
export type Output = Untrusted<OutputPayload>;
export interface OutputPayload {
  plan: PlanNode;
  schema: StandardSchema<unknown>;
}
export interface PlanNode {
  type: string;
  props: unknown;
  children?: readonly PlanNode[];
}

/** Streaming deltas, unchanged from the existing `AgentProvider` stream shape. */
export type Delta =
  | { kind: 'partial'; patch: unknown }
  | { kind: 'tool-call'; name: string }
  | { kind: 'final'; output: Output };

/**
 * The existing request-path contract (002/007) — the FACET of a runtime. UNCHANGED by this
 * feature; a runtime exposes it via `requestFacet()`. A v1 plugin that provides only this keeps
 * working, hosted by the native runtime (FR-002, FR-015).
 */
export interface AgentProvider {
  generate(p: Prompt, o?: GenOpts): Promise<Output>;
  stream(p: Prompt, o?: GenOpts): AsyncIterable<Delta>;
}

// ---------------------------------------------------------------------------
// FR-001 / FR-005 / FR-013 — the RuntimeProvider contract (the primary seam).
// ---------------------------------------------------------------------------

/**
 * What an `AgentRuntimeRef` implementation satisfies — the PRIMARY runtime attachment point
 * (FR-001). It owns a lifecycle, yields the request-path facet, and may expose optional,
 * HONEST facets (sessions/channels/schedules). The model/runtime is a swappable field of the
 * application, not the handler (P2).
 */
export interface RuntimeProvider {
  /** Honest, introspectable record of which facets this runtime provides. (FR-013) */
  readonly capabilities: RuntimeCapabilities;

  /** Start/connect the engine; runs at the kernel boot/`server:setup` phase. (FR-009) */
  boot(ctx: RuntimeCtx): Promise<RuntimeHandle>;
  /** Wire optional facets (channels/schedules) onto a booted handle. (FR-006, FR-007, FR-009) */
  attach(h: RuntimeHandle): Promise<void>;
  /** Tear down the engine; idempotent, safe to call once at `teardown`. (FR-009, NFR-008) */
  teardown(h: RuntimeHandle): Promise<void>;

  /**
   * Obtain the request-path facet — an `AgentProvider`-shaped capability for one render turn.
   * For the native runtime this returns the EXISTING default `AgentProvider` (007) unchanged,
   * so the hot path is byte-identical (FR-002, FR-003, NFR-001). The request pipeline
   * (003-runtime-lifecycle) calls this; it never knows which runtime produced the facet.
   */
  requestFacet(h: RuntimeHandle): AgentProvider;

  /** Durable conversations — present iff `capabilities.sessions.provided`. (FR-005) */
  sessions?: SessionFacet;
  /** Inbound messaging — present iff `capabilities.channels.provided`. (FR-006) */
  channels?: ChannelFacet;
  /** Time-triggered work — present iff `capabilities.schedules.provided`. (FR-007) */
  schedules?: ScheduleFacet;

  /**
   * For a code-shaped runtime: the artifacts it needs. The seam HANDS OFF production to the
   * materialization layer (sibling feature) — it never generates code here (FR-008, CON-002).
   */
  requiredArtifacts?(target: ArtifactTarget): RequiredArtifactsManifest;
}

/** `AgentRuntime` is an alias of the contract surface (the token-facing name). */
export type AgentRuntime = RuntimeProvider;

/**
 * The handle returned by `boot`. `kind` distinguishes the integration mechanism GENERICALLY,
 * without naming any product (FR-009):
 *   - `in-process`: the engine runs inside this Node process.
 *   - `service`:    the engine is a separate HTTP service, driven over `baseUrl`.
 *   - `loader`:     the engine assembles one prompt from files and calls a model in-process.
 */
export interface RuntimeHandle {
  readonly kind: 'in-process' | 'service' | 'loader';
  /** Set only for `service` engines (the base URL the host drives). */
  readonly baseUrl?: string;
}

/** Boot-time context the kernel passes to `boot`: merged config + a by-name secret accessor. */
export interface RuntimeCtx {
  /** Merged, deep-waterfall options for this runtime (the `runtime:` options block). */
  readonly options: Record<string, unknown>;
  /** Resolve a secret by NAME (P9) — the value is never present in `ever.yml`. (FR-011) */
  readonly secret: (name: string) => string | undefined;
  /** Structural observability sink the runtime contributes spans to. (FR-012) */
  readonly trace?: SpanSink;
}

// ---------------------------------------------------------------------------
// FR-013 — the honest capabilities descriptor.
// ---------------------------------------------------------------------------

/**
 * Which facets a runtime provides. The request-path facet is ALWAYS present; sessions/channels/
 * schedules are optional and each reports provided / not-provided HONESTLY — an unsupported
 * capability is a typed "not provided," never faked or silently no-oped (FR-013).
 */
export interface RuntimeCapabilities {
  /** Always true — every runtime exposes the request-path facet. */
  readonly request: true;
  readonly sessions: CapabilityState;
  readonly channels: CapabilityState;
  readonly schedules: CapabilityState;
}

/** A single facet's honest state: provided (with optional detail) or explicitly not. */
export type CapabilityState =
  | { readonly provided: true; readonly detail?: Record<string, unknown> }
  | { readonly provided: false; readonly reason?: string };

// ---------------------------------------------------------------------------
// FR-005 — sessions (first-class, optionally durable lifecycle objects).
// ---------------------------------------------------------------------------

/** Session management a runtime MAY own. Resume/ACL semantics are the runtime's (CL-2). */
export interface SessionFacet {
  openSession(h: RuntimeHandle, id?: string): Promise<Session>;
  resumeSession(h: RuntimeHandle, id: string): Promise<Session>;
  closeSession(s: Session): Promise<void>;
}

/**
 * A first-class, optionally-durable conversation that can span many turns; per-turn
 * `generate`/`stream` rides INSIDE it via `facet` (FR-005). `durable` declares whether the
 * session survives the process; the durable-resume protocol itself is the runtime's concern.
 */
export interface Session {
  readonly id: string;
  /** Whether this session is durable (survives restarts). Declared, not assumed. (FR-005) */
  readonly durable: boolean;
  /** The request-path facet scoped to this session (one render request === one turn). (NFR) */
  readonly facet: AgentProvider;
}

// ---------------------------------------------------------------------------
// FR-006 / FR-007 — channels (inbound) and schedules (time-triggered) facets.
// ---------------------------------------------------------------------------

/**
 * Inbound messaging a runtime MAY expose. These bridge onto Ever Zero's native channel seam where it
 * exists; until then a runtime may serve them through this facet (CL-4). The native runtime has
 * NO inbound channels today (FR-006).
 */
export interface ChannelFacet {
  /** Channels this runtime exposes, each with its inbound verb(s). */
  list(): readonly ChannelDescriptor[];
}
export interface ChannelDescriptor {
  readonly name: string;
  readonly verbs: readonly InboundVerb[];
}
export type InboundVerb = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'WS';

/** Time-triggered work a runtime MAY expose; bridged onto Ever Zero's schedule mechanism. (FR-007) */
export interface ScheduleFacet {
  list(): readonly ScheduleDescriptor[];
}
export interface ScheduleDescriptor {
  readonly name: string;
  readonly cron: string;
  /** Named calendar zone when declared. Omission uses the provider's default. */
  readonly timezone?: string;
}

// ---------------------------------------------------------------------------
// FR-008 / CON-002 — the materialization HAND-OFF (no generation here).
// ---------------------------------------------------------------------------

/** Opaque reference to the target a code-shaped runtime materializes for. */
export type ArtifactTarget = { readonly name: string };

/**
 * A code-shaped runtime's declaration of the artifacts it needs. This feature defines ONLY the
 * hand-off shape; the materialization layer (`MaterializationProviderRef`, sibling feature)
 * consumes it to produce/eval-gate/cache. Generated artifacts are BUILD artifacts, never facts
 * (P1, FR-008, CON-002).
 */
export interface RequiredArtifactsManifest {
  readonly target: ArtifactTarget;
  readonly artifacts: readonly RequiredArtifact[];
}
export interface RequiredArtifact {
  /** Where the runtime expects it, e.g. a generated typed tool module. */
  readonly path: string;
  readonly kind: 'agent' | 'tool' | 'channel' | 'export';
}

/**
 * The typed status the seam reports when asked about a code-shaped runtime's artifacts. When the
 * materialization layer is not enabled, the seam reports `pending` (which artifacts, which
 * target) — it MUST NOT fabricate artifacts or require code in the data repo (FR-008, edge case).
 */
export type RuntimeArtifactStatus =
  | { readonly state: 'satisfied' }
  | { readonly state: 'pending'; readonly target: ArtifactTarget; readonly missing: readonly string[] }
  | { readonly state: 'not-applicable' }; // a facts-shaped runtime needs no code

// ---------------------------------------------------------------------------
// FR-016 — declarative runtime selection (the `ever.yml runtime:` shape).
// ---------------------------------------------------------------------------

/**
 * The declarative selection of the active runtime: a token (matched against a plugin's name
 * tokens) plus an optional runtime-scoped options block. Reaches the kernel through the existing
 * declarative-selection waterfall — the kernel never opens `ever.yml` itself; secrets are
 * referenced by NAME only (FR-016, P1, P9). Omit it entirely → the native runtime wins (FR-010).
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

/**
 * The least-privilege resources a runtime plugin declares; the kernel grants ONLY these (P9,
 * FR-011). Every field defaults to the empty/most-restricted set (allow-list, not deny-list).
 * Secret NAMES must be resolvable by the secrets provider; a blank credential is treated as
 * ABSENT, never sent as an empty token (NFR-002).
 */
export interface RuntimeNeeds {
  /** Egress hosts the runtime may reach; default `[]` (deny-all). */
  network?: readonly string[];
  /** Secret NAMES it may read, resolved by name through the secrets provider. */
  secrets?: readonly string[];
  /** Path globs + mode it may write; default: the data repo is read-only. */
  filesystem?: readonly FsGrant[];
}
export interface FsGrant {
  path: string;
  mode: 'ro' | 'rw';
}

// ---------------------------------------------------------------------------
// Token mints (PROPOSED) — identical ceremony to AgentProviderRef / DeployTargetRef.
// ---------------------------------------------------------------------------

/**
 * Minted exactly like every existing ref via `defineToken<T>(id)` — a phantom-typed
 * `ProviderRef<T>` whose type is compile-time only (`plugin/src/tokens.ts`). Winner-take-all per
 * ref; selected by the `ever.yml` `runtime:` token; resolved once at boot. Canonical name
 * `AgentRuntimeRef`; `RuntimeProviderRef` is the alias (matching `AgentProviderRef → AgentProvider`,
 * spec CL-5):
 *
 *   import { defineToken } from '@ever-zero/plugin';
 *   export const AgentRuntimeRef = defineToken<RuntimeProvider>('ever.runtime');
 *   export const RuntimeProviderRef = AgentRuntimeRef; // alias — same socket
 *
 * Note: this is additive (FR-015). Existing tokens — `AgentProviderRef`, `GroundingProviderRef`,
 * `DecodeBackendRef`, etc. — are unchanged; a v1 `AgentProvider`-only plugin still works.
 */
export declare const AgentRuntimeRef: ProviderRef<RuntimeProvider>;
export declare const RuntimeProviderRef: ProviderRef<RuntimeProvider>;

// ---------------------------------------------------------------------------
// Opaque placeholders for types owned elsewhere (kept abstract on purpose).
// ---------------------------------------------------------------------------

/** Brand from `core/src/agent/output.ts`: never execute/project without the policy gate. */
export type Untrusted<T> = { readonly __untrusted: unique symbol; readonly value: T };
/** Phantom-typed token; the `T` is erased at runtime (`plugin/src/tokens.ts`). */
export type ProviderRef<T> = { readonly id: string; readonly __t?: T };
/** A structural-span sink the runtime contributes to (FR-012; mirrors 007 observability). */
export type SpanSink = { emit(name: string, attrs?: Record<string, unknown>): void };

export type ModelRef = string;
export type SkillRef = unknown;
export type ToolSet = unknown;
export type MemoryStore = unknown;
export type StopCondition = unknown;
export type StandardSchema<T> = { readonly __schema?: T };
