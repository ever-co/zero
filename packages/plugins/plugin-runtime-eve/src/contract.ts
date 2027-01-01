/**
 * VENDORED CONTRACT — copied from docs/specs/043-plugin-runtime-eve/contracts/plugin-runtime-eve.ts.
 * The docs/specs copy is AUTHORITATIVE; this is the in-package vendored copy so tests + impl share
 * ONE source of types (the spec-contracts-are-vendored rule). The ONLY substantive change from the
 * spec copy is the `@ever-zero/core` import block: the contract was authored against PROPOSED-but-now-REAL
 * names; this file rewires those imports to the LANDED @ever-zero/core types and ALIASES the contract-only
 * names to their landed equivalents (noted inline). No behavior is changed — these are type aliases.
 *
 * NAME MAP (contract name -> landed @ever-zero/core type):
 *   AgentRuntime        -> RuntimeProvider                (035; `AgentRuntime` is also a core alias)
 *   RuntimeCtx          -> RuntimeCtx                      (035; real)
 *   RuntimeHandle       -> RuntimeHandle                   (035; real — its `kind` includes 'service')
 *   ChannelBinding      -> ChannelDescriptor               (035 ChannelFacet's descriptor)
 *   ScheduleBinding     -> ScheduleDescriptor              (035 ScheduleFacet's descriptor)
 *   SessionStore        -> SessionFacet                    (035; real)
 *   CapabilityManifest  -> RuntimeNeeds                    (035; the least-privilege needs record)
 *   MaterializationTarget -> MaterializationTarget         (037; real)
 *   ArtifactManifest    -> ArtifactManifest                (037; real)
 *   TargetContext       -> TargetContext                   (037; real)
 *   ProviderRef         -> ProviderRef                     (001; real)
 *
 * ----------------------------------------------------------------------------------------------------
 * Contract: `@ever-zero/plugin-runtime-eve` — the OPT-IN runtime-provider plugin that integrates
 * the external OSS framework Eve (Vercel's Apache-2.0 durable-agent framework) as an Ever Zero
 * runtime behind the runtime seam.
 *
 * Feature: 043-plugin-runtime-eve (kind: integration). This is the FIRST guest-runtime
 *   plugin to PROVIDE the seam minted by 035-runtime-provider; it is not core. It lets a
 *   code-free Ever Zero data repo run on Eve WITHOUT committing code: the generation layer
 *   (037) materializes Eve's `agent/` tree from facts, and this plugin drives the resulting
 *   RUNNING Eve service exclusively through Eve's PUBLIC surface — the `eve` / `eve/client`
 *   package and the stable `/eve/v1` HTTP protocol. It NEVER vendors, forks, or imports Eve
 *   internals; Eve is an external project Ever Zero INTEGRATES, never copies.
 *
 * LOAD-BEARING INVARIANT: this plugin drives Eve EXCLUSIVELY through Eve's public surface —
 *   `eve/client` speaking `/eve/v1` — and NEVER hand-rolls the protocol, vendors/forks Eve, or
 *   imports an Eve internal. Eve's `agent/` tree is materialized by 037 (facts -> build artifact),
 *   born `Untrusted`, eval-gated by typecheck + `eve info` and cleared by the policy gate before it
 *   backs any render; ONE Ever Zero render request maps to exactly ONE Eve turn. The plugin is INERT
 *   unless `ever.yml` selects its token (opt-in only; never a default).
 *
 * Constitution: P1 (data repo is facts; Eve's `agent/` tree is a build artifact), P2 (the Agent is
 *   the request handler; this plugin is one swappable runtime behind the seam), P6 (every Eve turn
 *   result is born `Untrusted` and MUST clear the policy gate), P8 (a swappable plugin — selecting it
 *   touches no core), P9 (selected by token, resolved once at boot, least-privilege manifest, secrets
 *   BY NAME — the model never sees them).
 */

import type {
  // Reused, already-real Ever Zero seam types (NOT introduced here).
  AgentProvider,
  Prompt,
  GenOpts,
  Output,
  Delta,
  // The 035 runtime seam this plugin PROVIDES (landed).
  RuntimeCtx,
  RuntimeHandle,
  ChannelDescriptor,
  ChannelFacet,
  ScheduleDescriptor,
  ScheduleFacet,
  SessionFacet,
  RuntimeNeeds,
  RuntimeProvider,
  // The 037 engine this plugin CONSUMES as a registrant (landed).
  MaterializationTarget,
  ArtifactManifest,
  TargetContext,
  ProviderRef,
} from "@ever-zero/core";

// --- Contract-name aliases to the landed @ever-zero/core types (see NAME MAP above) -----------------
/** Contract `AgentRuntime` -> landed `RuntimeProvider` (035; `AgentRuntime` is also a core alias). */
export type AgentRuntime = RuntimeProvider;
/** Contract `ChannelBinding` -> landed `ChannelDescriptor` (035 ChannelFacet's descriptor). */
export type ChannelBinding = ChannelDescriptor;
/** Contract `ScheduleBinding` -> landed `ScheduleDescriptor` (035 ScheduleFacet's descriptor). */
export type ScheduleBinding = ScheduleDescriptor;
/** Contract `SessionStore` -> landed `SessionFacet` (035; durable conversation lifecycle). */
export type SessionStore = SessionFacet;
/** Contract `CapabilityManifest` -> landed `RuntimeNeeds` (035; the least-privilege needs record). */
export type CapabilityManifest = RuntimeNeeds;

// ===========================================================================
// 1. Selection + run-mode — the plugin's own ever.yml-facing config (FR-001/008).
// ===========================================================================

/**
 * The three accepted selection tokens for this plugin (standard provider-resolution forms).
 * `ever.yml` `providers.agent` is matched against these; anything else leaves the native
 * runtime in place. (FR-001.)
 */
export type EveSelectionToken =
  | "@ever-zero/plugin-runtime-eve"
  | "ever-plugin-runtime-eve"
  | "eve";

/**
 * The run-mode is plugin CONFIG, kept generic in the 035 seam. Eve's allowed modes (FR-008; D10):
 *   - `subprocess` (DEFAULT): the plugin runs `eve build` + `eve start` and supervises the child.
 *   - `attach`: connect to an already-running Eve at `EVE_BASE_URL` (a by-name secret); spawn nothing.
 *   - `remote`: an explicit alias of attach for a hosted/shared Eve (same `run` path).
 */
export type EveRunMode = "subprocess" | "attach" | "remote";

/** OSS sandbox backends this plugin may pin for self-host; `vercel` is opt-in-within-opt-in. */
export type EveSandboxBackend =
  | "just-bash" // pure-JS, zero-dependency — the OSS default
  | "docker"
  | "microsandbox"
  | "custom"
  | "vercel"; // COMMERCIAL — explicit opt-in only, NEVER a default (OSS-only rule)

/** The merged `runtime.eve` options block (deep-merge waterfall; all keys optional). */
export interface EvePluginConfig {
  /** FR-008: run-mode; default `subprocess`. `attach`/`remote` need `EVE_BASE_URL`. */
  readonly mode?: EveRunMode;
  /** FR-010: self-host sandbox backend; default `just-bash` (OSS); `vercel` opt-in only. */
  readonly sandbox?: EveSandboxBackend;
  /** FR-014: whether the materialized `agent/` tree is committed (marked) or cache-only (default). */
  readonly commit_generated?: boolean;
  /** Pinned Eve version the plugin builds/drives against (pre-1.0; pin, never float). FR-016. */
  readonly eveVersion?: string;
}

// ===========================================================================
// 2. The integration mechanism — supervise / attach over eve/client (FR-002..004).
// ===========================================================================

/**
 * The two run topologies. `subprocess` is the default self-contained path; `attach`/`remote`
 * push Eve's lifetime to an external operator. Both drive Eve through `eve/client` only.
 */
export interface EveServiceConfig {
  readonly mode: EveRunMode;
  /** subprocess: where the materialized `agent/` tree lives (the build-cache dir). */
  readonly projectDir?: string;
  /** attach/remote: the NAME of the secret holding the base URL (default `EVE_BASE_URL`). */
  readonly baseUrlSecretName?: string;
  /** FR-009/P9: the SECRET NAME for the `/eve/v1` route-auth bearer. */
  readonly routeTokenName: string;
  /** FR-009/P9: the SECRET NAME for the model credential forwarded into a supervised child. */
  readonly modelKeyName?: string;
  /** FR-009/P9: by-NAME secret accessor; values never appear in `ever.yml`. */
  readonly resolveSecret: (name: string) => string | undefined;
}

/**
 * Owns the lifetime of the Eve service this plugin talks to. The ONLY place that touches
 * child processes or the filesystem (matching the least-privilege manifest, §6).
 */
export interface EveServiceSupervisor {
  /** The live `/eve/v1` origin (incl. the `EVE_ROUTE_PREFIX` = `/eve/v1`), set after start. */
  readonly baseUrl: string;
  /** Bring up a reachable `/eve/v1` by supervising (`eve build`+`eve start`) or attaching. */
  startOrAttach(): Promise<void>;
  /** The bearer header `eve/client` presents; the token VALUE is resolved by NAME (P9). */
  authHeaders(): Record<string, string>;
  /** Stop ONLY a child we spawned; an ATTACHED service is left running (we never owned it). */
  stop(): Promise<void>;
}

// ===========================================================================
// 3. v1 — implement the EXACT AgentProvider contract over a running Eve service.
// ===========================================================================

/**
 * v1 attaches at the real, shipped `AgentProviderRef`. An Eve-over-`eve/client` provider is a hosted
 * backend reached over HTTP; `generate` is defined via `stream` so there is ONE translation path;
 * both return `Output = Untrusted<OutputPayload>`. (FR-008.)
 */
export interface EveAgentProvider extends AgentProvider {
  generate(p: Prompt, o?: GenOpts): Promise<Output>;
  stream(p: Prompt, o?: GenOpts): AsyncIterable<Delta>;
}

/**
 * Factory the plugin registers against `AgentProviderRef` (`lifetime: 'singleton'`). The returned
 * provider holds the supervised service handle (or a remote `Client`) and speaks `/eve/v1` only.
 */
export declare function createEveAgentProvider(
  getService: () => EveServiceSupervisor,
): EveAgentProvider;

// ===========================================================================
// 4. v2 — the additive AgentRuntime (boot/attach/dispose + sessions/channels/schedules).
// ===========================================================================

/**
 * Eve is the strongest case for the 035 `AgentRuntimeRef`. v2 is PURELY ADDITIVE over v1:
 *   - `run`/`stream` are the SAME shapes as v1 `generate`/`stream`.
 *   - `RuntimeHandle.kind` is `'service'` with a `baseUrl`.
 *   - `boot`/`attach`/`dispose` move the service start/stop onto the seam.
 *   - `sessions`/`channels`/`schedules` expose Eve's durable surfaces. (FR-004.)
 */
export interface EveRuntime extends AgentRuntime {
  /** subprocess: materialize `agent/` -> `eve build` -> spawn `eve start`; attach: connect URL. */
  boot(ctx: RuntimeCtx): Promise<EveRuntimeHandle>;
  /** Wire Eve's channels + schedules onto the booted handle (bridged seams). */
  attach(h: EveRuntimeHandle): Promise<void>;
  /** One Ever Zero render request -> one Eve turn over `eve/client`; result -> `Untrusted<Output>`. */
  run(p: Prompt, o?: GenOpts): Promise<Output>;
  stream(p: Prompt, o?: GenOpts): AsyncIterable<Delta>;
  /** subprocess: stop the supervised child; attach/remote: no-op (not owned). */
  dispose(h: EveRuntimeHandle): Promise<void>;
  /** Eve's durable conversations (survive restarts; span days) — the landed 035 SessionFacet. */
  sessions?: SessionStore;
  /**
   * Eve's inbound channels, surfaced through the landed 035 `ChannelFacet` (`list()` yields the
   * per-channel {@link ChannelBinding} descriptors), declared for the `ChannelProviderRef` bridge
   * (feeds 038). NOTE: the spec contract typed this as `readonly ChannelBinding[]`; it is aliased to
   * the landed `ChannelFacet` so `EveRuntime` extends the landed `RuntimeProvider` (the bindings ride
   * inside `ChannelFacet.list()`).
   */
  channels?: ChannelFacet;
  /**
   * Eve's schedules, surfaced through the landed 035 `ScheduleFacet` (`list()` yields the per-schedule
   * {@link ScheduleBinding} descriptors). Aliased from the spec's `readonly ScheduleBinding[]` to the
   * landed `ScheduleFacet` for the same reason as `channels`.
   */
  schedules?: ScheduleFacet;
}

/** Eve always boots a `service`-kind handle (it is the only guest with no in-process API). */
export interface EveRuntimeHandle extends RuntimeHandle {
  readonly kind: "service";
  /** Set always for Eve: the local `127.0.0.1:<port>/eve/v1` origin, or the attach `EVE_BASE_URL`. */
  readonly baseUrl: string;
}

export declare function createEveRuntime(ctx: RuntimeCtx): EveRuntime;

// ===========================================================================
// 5. Materialization — the Eve target registered against MaterializationProviderRef (037).
// ===========================================================================

/**
 * Eve's compiler expects a DIRECTORY OF CODE (the `agent/` tree). An Ever Zero data repo holds no code
 * (P1), so this plugin registers an Eve `MaterializationTarget` that declares the required-artifacts
 * manifest; the 037 engine produces them. The Eve validator slot is `eve info` — run through Eve's
 * PUBLIC CLI, never reimplemented. (FR-005..007.)
 */
export interface EveMaterializationTarget extends MaterializationTarget {
  /** Opaque, generic target id used as the cache namespace (037 `TargetRef`). */
  readonly id: "runtime:eve";
  /** STEP 1 — the Eve required-artifacts manifest (pure over presence/shape). */
  declareManifest(ctx: TargetContext): ArtifactManifest;
  /** STEP 4 (L2) — Eve's OWN validator via the public CLI `eve info`; never reimplemented. */
  validate?: MaterializationTarget["validate"];
}

/**
 * Honor `eve build`'s ENVIRONMENT-CONDITIONAL output rather than assuming one shape. `.eve/` is
 * ALWAYS a build artifact (P1), never a fact.
 */
export type EveBuildOutputShape =
  | { readonly kind: "eve-artifacts"; readonly dir: ".eve" } // always — discovery/compile
  | { readonly kind: "nitro-node"; readonly dir: ".output" } // default self-host (eve start)
  | { readonly kind: "vercel-output"; readonly dir: ".vercel/output" }; // when VERCEL set (Cron)

// ===========================================================================
// 6. The least-privilege capability manifest (P9) — declared by the plugin, enforced at resolve.
// ===========================================================================

/**
 * Network scopes to the model endpoint + selected connections + ONLY enabled channel platforms; and
 * — attach mode — the remote Eve origin. Secrets are BY NAME (P9). Filesystem write scope is the
 * build cache only, NEVER the data repo. (FR-009.) Modeled over the landed `RuntimeNeeds`.
 */
export interface EveCapabilityManifest extends CapabilityManifest {
  /** Egress allow-list; default deny-all. Placeholders resolved from config, not literals. */
  readonly network?: readonly string[];
  /** Secret NAMES this plugin reads; each MUST also appear in `ever.yml` `secrets:`. */
  readonly secrets?: readonly string[];
}

// ===========================================================================
// 7. Self-host provisioning (subprocess mode only) — what `eve start` needs (FR-010..012).
// ===========================================================================

/**
 * The provisioning burden that makes Eve the most infra-heavy runtime. In `subprocess` mode the
 * plugin must provide a real substrate around `eve start`; in `attach`/`remote` mode these are the
 * upstream operator's responsibility. (FR-010..012.)
 */
export interface EveSelfHostProvisioning {
  /** Durable workflow store; a writable gitignored `.workflow-data` dir. */
  readonly workflowStoreDir: string;
  /** OSS sandbox backend pinned for self-host (`just-bash` default); `vercel` opt-in only. */
  readonly sandbox: EveSandboxBackend;
  /** Model credential, BY NAME (P9) — forwarded into the child env; never logged/inlined. */
  readonly modelKeyName: string;
  /** Route-auth secret name(s), BY NAME (P9), for the channel-layer `AuthFn` walk. */
  readonly routeAuthSecretNames: readonly string[];
  /** Whether schedules are enabled — requires the scheduled-task runner (native substrate). */
  readonly schedulesEnabled: boolean;
}

// ===========================================================================
// 8. Token re-exports — the seams this plugin binds, imported never stringified.
// ===========================================================================

/**
 * The plugin PROVIDES (registers an Eve impl against) these seams; it never mints a token.
 * v2: `AgentRuntimeRef` (035, landed). Imported from `@ever-zero/core` — a wrong token is a COMPILE error.
 */
export declare const AgentProviderRef: ProviderRef<AgentProvider>; // real (ever.agent)
export declare const AgentRuntimeRef: ProviderRef<RuntimeProvider>; // landed (@ever-zero/core:agent-runtime)
