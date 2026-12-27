/**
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
 * Integration boundary (binding — this is an integration plugin, so naming the product IS
 *   allowed here, framed strictly as integration):
 *   - Eve has NO public in-process Node API to load+compile+run an agent (its public barrel
 *     exports only `defineAgent`/`defineRemoteAgent`); a host can only invoke a *running* Eve
 *     service over HTTP. So this plugin SUPERVISES a running Eve service (subprocess default)
 *     or ATTACHES to one (remote), and drives it over `eve/client` only.
 *   - The data repo stays code-free facts (P1); Eve's `agent/*.ts` is a BUILD ARTIFACT
 *     produced by 037, born `Untrusted`, eval-gated (typecheck + `eve info`) + policy-gated,
 *     cached by `(target, dataVersion, seed)`, committed only on opt-in as a marked artifact.
 *   - Eve is opt-in ONLY, never a default (OSS-only-defaults rule: Eve is a Vercel-ecosystem
 *     framework; the native Ever Zero runtime stays the default). Selected by token in `ever.yml`.
 *
 * 
 *
 * Constitution: P1 (data repo is facts, never code — Eve's `agent/` tree is a build artifact,
 *   never committed unless marked), P2 (the Agent is the request handler; this plugin is one
 *   swappable runtime behind the seam), P6 (every Eve turn result is born `Untrusted` and
 *   MUST clear the policy gate before it is projected/executed), P8 (everything is a swappable
 *   plugin except the fixed substrate — this is exactly such a plugin; selecting/swapping it
 *   touches no core), P9 (selected by token in `ever.yml`, resolved once at boot, least-
 *   privilege manifest, secrets BY NAME — the model never sees them).
 *
 * LOAD-BEARING INVARIANT: this plugin drives Eve EXCLUSIVELY through Eve's public surface —
 *   `eve/client` (`Client`/`ClientSession`/`ClientError`) speaking `/eve/v1` — and NEVER
 *   hand-rolls the protocol, vendors/forks Eve, or imports an Eve internal. Eve's `agent/`
 *   tree is materialized by 037 (facts -> build artifact), born `Untrusted`, eval-gated by
 *   typecheck + `eve info` and cleared by the policy gate before it backs any render; ONE
 *   Ever Zero render request maps to exactly ONE Eve turn (cache-first — durable sessions/parking
 *   are reserved for the channel + schedule paths). The plugin is INERT unless `ever.yml`
 *   selects its token (opt-in only; never a default), supervises (or attaches to) the service
 *   under a least-privilege manifest with all secrets resolved BY NAME, and the supervised
 *   child is owned for `boot`/`dispose` while an attached service is never stopped.
 *
 * Illustrative TypeScript, not an implementation. `@ever-zero/plugin-runtime-eve` does not exist
 * in the Ever Zero repo today — all plugin-side types are PROPOSED. The Ever Zero-side seam types
 * (`AgentProvider`, `AgentRuntime`, `Output`, `Delta`, `definePlugin`, `AgentProviderRef`,
 * `AgentRuntimeRef`) and the Eve-side surface (`eve/client`, `/eve/v1`, `eve build`/`eve start`,
 * `eve info`, `EVE_BASE_URL`, `EVE_ROUTE_PREFIX`) are real and cited; the glue is the proposal.
 */

import type {
  // Reused, already-real Ever Zero seam types (NOT introduced here).
  AgentProvider,
  Prompt,
  GenOpts,
  Output,
  Delta,
  // The 035 runtime seam this plugin PROVIDES (proposed token + contract).
  AgentRuntime,
  RuntimeCtx,
  RuntimeHandle,
  ChannelBinding,
  ScheduleBinding,
  SessionStore,
  CapabilityManifest,
  // The 037 engine this plugin CONSUMES as a registrant (proposed).
  MaterializationTarget,
  ArtifactManifest,
  TargetContext,
  ProviderRef,
} from "@ever-zero/core";

// ===========================================================================
// 1. Selection + run-mode — the plugin's own ever.yml-facing config (FR-001/008).
// ===========================================================================

/**
 * The three accepted selection tokens for this plugin (standard provider-resolution forms).
 * `ever.yml` `providers.agent` is matched against these; anything else leaves the native
 * runtime in place. (FR-001)
 */
export type EveSelectionToken =
  | "@ever-zero/plugin-runtime-eve"
  | "ever-plugin-runtime-eve"
  | "eve";

/**
 * The run-mode is plugin CONFIG, kept generic in the 035 seam (`RuntimeCtx.mode`). Eve's
 * allowed modes (FR-008):
 *   - `subprocess` (DEFAULT): the plugin runs `eve build` + `eve start` and supervises the
 *     child Nitro service, then drives its local origin.
 *   - `attach`: the plugin connects to an already-running Eve at `EVE_BASE_URL` (a by-name
 *     secret) and supervises nothing — selected IMPLICITLY when `EVE_BASE_URL` is present.
 *   - `remote`: an explicit alias of attach for a hosted/shared Eve (same `run` path).
 */
export type EveRunMode = "subprocess" | "attach" | "remote";

/** OSS sandbox backends this plugin may pin for self-host; `vercel` is opt-in-within-opt-in. */
export type EveSandboxBackend =
  | "just-bash" // pure-JS, zero-dependency — the OSS default
  | "docker"
  | "microsandbox"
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
 * (FR-002/FR-003)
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
 * `subprocess`: run `eve build` then `eve start` and wait for `/eve/v1` health.
 * `attach`/`remote`: probe `EVE_BASE_URL` and spawn NOTHING. (FR-002/FR-004; Appendix E.4.)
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
 * v1 attaches at the real, shipped `AgentProviderRef` with ZERO core change — the source
 * comment already blesses "LangGraph, Mastra, LlamaIndex, and direct vendor SDKs each
 * implement this SAME contract." An Eve-over-`eve/client` provider is exactly that: a hosted
 * backend reached over HTTP. `generate` is defined via `stream` so there is ONE translation
 * path; both return `Output = Untrusted<OutputPayload>`. (FR-003)
 *
 * Mapping (illustrative):
 *   - one Ever Zero `generate` call           -> one Eve TURN inside a `ClientSession`
 *   - `Prompt` string / `intent`         -> the turn message; `grounding` -> turn context
 *   - `GenOpts.signal`                   -> abort the in-flight turn
 *   - per-turn `outputSchema`            -> constrains the Eve result -> `OutputPayload.schema`
 *   - Eve NDJSON event stream            -> `Delta` (`partial` | `tool-call` | terminal `final`)
 *   - the Eve final plan                 -> `Output`, born `Untrusted` (cleared by the gate)
 */
export interface EveAgentProvider extends AgentProvider {
  generate(p: Prompt, o?: GenOpts): Promise<Output>;
  stream(p: Prompt, o?: GenOpts): AsyncIterable<Delta>;
}

/**
 * Factory the plugin registers against `AgentProviderRef` (`lifetime: 'singleton'` — the
 * service is booted once, not per request). The returned provider holds the supervised
 * service handle (or a remote `Client`) and speaks `/eve/v1` via `eve/client` only.
 */
export declare function createEveAgentProvider(
  getService: () => EveServiceSupervisor,
): EveAgentProvider;

// ===========================================================================
// 4. v2 — the additive AgentRuntime (boot/attach/dispose + sessions/channels/schedules).
// ===========================================================================

/**
 * Eve is the strongest case for the 035 `AgentRuntimeRef`: it has the MOST lifecycle the
 * request-shaped seam cannot hold (it MUST boot/attach a service, ships 8 channels and
 * first-class schedules, holds durable sessions). v2 is PURELY ADDITIVE over v1:
 *   - `run`/`stream` are the SAME shapes as v1 `generate`/`stream` (strict subset).
 *   - `RuntimeHandle.kind` is `'service'` with a `baseUrl` (the local origin, or `EVE_BASE_URL`).
 *   - `boot`/`attach`/`dispose` move the service start/stop OFF plugin hooks ONTO the seam.
 *   - `sessions`/`channels`/`schedules` expose Eve's durable surfaces (channels bridge via
 *     `ChannelProviderRef`). (FR-004)
 *
 * The SAME plugin provides BOTH registrations; `generate` delegates into `run`. Nothing in v1
 * is removed (FR-017).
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
  /** Eve's durable conversations (survive restarts; span days). */
  sessions?: SessionStore;
  /** Eve's 8 inbound channels, declared for the `ChannelProviderRef` bridge (feeds 038). */
  channels?: readonly ChannelBinding[];
  /** Eve's schedules, declared as cron/scheduled turns. */
  schedules?: readonly ScheduleBinding[];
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
 * Eve's compiler expects a DIRECTORY OF CODE (the `agent/` tree). An Ever Zero data repo holds no
 * code (P1), so this plugin registers an Eve `MaterializationTarget` that declares the
 * required-artifacts manifest; the 037 engine produces them (deterministic where a 1:1 map
 * exists, AI-codegen for YAML/learned tools, `copy` for skills). The Eve validator slot is
 * `eve info` — run through Eve's PUBLIC CLI, never reimplemented. (FR-005..007)
 *
 * The Eve manifest (slots from Eve; "Generated from facts" -> "category"):
 *   agent/agent.ts              <- ever.yml model/runtime + assembled identity   deterministic
 *   agent/instructions.md       <- assembled instructions (+ recognized SOUL/RULES) deterministic
 *   agent/tools/<n>.ts          <- tools/<n>.yaml OR a tool learned in `0` chat   AI-codegen
 *   agent/channels/<n>.ts       <- declared channels (root-only; opt-in)          deterministic
 *   agent/connections/<n>.ts    <- declared MCP/OpenAPI connections              deterministic
 *   agent/schedules/<n>.ts      <- ever.yml schedule: (root-only; opt-in)         deterministic
 *   agent/skills/<n>/SKILL.md   <- .ever/skills/<n>/SKILL.md                      VERBATIM copy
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
 * Honor `eve build`'s ENVIRONMENT-CONDITIONAL output rather than assuming one shape. `.eve/` is ALWAYS a build artifact (P1), never a fact.
 */
export type EveBuildOutputShape =
  | { readonly kind: "eve-artifacts"; readonly dir: ".eve" } // always — discovery/compile
  | { readonly kind: "nitro-node"; readonly dir: ".output" } // default self-host (eve start)
  | { readonly kind: "vercel-output"; readonly dir: ".vercel/output" }; // when VERCEL set (Cron)

// ===========================================================================
// 6. The least-privilege capability manifest (P9) — declared by the plugin, enforced at resolve.
// ===========================================================================

/**
 * Network scopes to the model endpoint + selected MCP/OpenAPI connections + ONLY enabled
 * channel platforms (never a blanket allow) and — attach mode — the remote Eve origin.
 * Secrets are BY NAME (P9): model key, `EVE_BASE_URL` (attach), route-auth, per-channel
 * tokens. Filesystem write scope is the build cache only (`.workflow-data` + the materialized
 * `agent/`), NEVER the data repo. Secrets never enter the sandbox; Eve's model never sees them.
 * (FR-009)
 */
export interface EveCapabilityManifest extends CapabilityManifest {
  /** Egress allow-list; default deny-all. Placeholders resolved from config, not literals. */
  readonly network?: readonly string[];
  /** Secret NAMES this plugin reads; each MUST also appear in `ever.yml` `secrets:`. */
  readonly secrets?: readonly (
    | "AI_GATEWAY_API_KEY" // or the provider-specific model key
    | "EVE_BASE_URL" // attach/remote mode only
    | `EVE_ROUTE_AUTH_${string}` // the selected AuthFn's secret(s)
    | `CHANNEL_${string}` // per-channel tokens (enabled channels only)
    | (string & {})
  )[];
}

// ===========================================================================
// 7. Self-host provisioning (subprocess mode only) — what `eve start` needs (FR-010..012).
// ===========================================================================

/**
 * The provisioning burden that makes Eve the most infra-heavy runtime. In `subprocess` mode
 * the plugin must provide a real substrate around `eve start`; in `attach`/`remote` mode these
 * are the upstream operator's responsibility.
 */
export interface EveSelfHostProvisioning {
  /** Durable workflow store (SDK local world); a writable gitignored `.workflow-data` dir. */
  readonly workflowStoreDir: string;
  /** OSS sandbox backend pinned for self-host (`just-bash` default); `vercel` opt-in only. */
  readonly sandbox: EveSandboxBackend;
  /** Model credential, BY NAME (P9) — forwarded into the child env; never logged/inlined. */
  readonly modelKeyName: string;
  /** Route-auth secret name(s), BY NAME (P9), for the channel-layer `AuthFn` walk. */
  readonly routeAuthSecretNames: readonly string[];
  /** Whether schedules are enabled — requires Nitro's scheduled-task runner (native substrate). */
  readonly schedulesEnabled: boolean;
}

// ===========================================================================
// 8. Token re-exports (PROPOSED) — the seams this plugin binds, imported never stringified.
// ===========================================================================

/**
 * The plugin PROVIDES (registers an Eve impl against) these seams; it never mints a token.
 * v1: `AgentProviderRef` (real, shipped). v2: `AgentRuntimeRef` (035, proposed).
 * Registrant of: `MaterializationProviderRef` (037) and the `ChannelProviderRef` bridge (038).
 * Imported from `@ever-zero/core` / `@ever-zero/plugin`; a wrong token is a COMPILE error.
 */
export declare const AgentProviderRef: ProviderRef<AgentProvider>; // real (ever.agent)
export declare const AgentRuntimeRef: ProviderRef<AgentRuntime>; // proposed (ever.runtime)
