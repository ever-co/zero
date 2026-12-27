/**
 * Contract: @ever-zero/plugin — the plugin-authoring surface.
 *
 * Feature 001-plugin-kernel. Authoritative TS shape of an Ever Zero plugin (Listing 14, §31) and the
 * single typed entry point `definePlugin` (§73). Every token is imported, never referenced by
 * string, so a typo is a compile error, not a silent runtime miss (FR-002, FR-020, §73).
 *
 * This file is the design contract; the implementation lives in packages/plugin/src.
 * Interfaces the refs point at (GitProvider, AgentProvider, …) are owned by @ever-zero/core.
 *
 * ── AS-BUILT ALIGNMENT NOTE ────────────────────────────────────────────────
 * The shipped `@ever-zero/plugin` matches this contract with these documented refinements
 * (all additive; FR-022 … FR-038):
 *   • The phantom field is typed `() => T` (a thunk), not `T`, so the brand never forces a
 *     `T` value to exist while keeping two refs with different `T` incompatible.
 *   • Tokens are minted by the work-free factories `defineToken<T>(id)` / `definePoint<T>(id)`
 *     (added below); known refs use the `…Ref` suffix and carry real ids (`ever.git`, …).
 *   • `definePlugin` performs one cheap guard (rejects a non-object / missing `name`); it does
 *     no lifecycle work (FR-024).
 *   • `@ever-zero/plugin` additionally re-exports the agentic-primitive points + helpers (027, FR-037)
 *     and the execution-placement policy shapes + helpers (026, FR-038) — noted at the foot.
 * ───────────────────────────────────────────────────────────────────────────
 */

// ---------------------------------------------------------------------------
// Typed tokens — compile-time identity (Backstage-style refs, §31)
// ---------------------------------------------------------------------------

declare const __provider: unique symbol;
declare const __point: unique symbol;

/**
 * A token identifying ONE swappable capability. Exactly one provider wins per ref (§32).
 *
 * AS-BUILT: the phantom field is `() => T` (see alignment note); shown as `T` here historically.
 * Either encoding gives the same compile-time identity guarantee (FR-002).
 */
export interface ProviderRef<T> {
  readonly id: string;
  /** phantom — never present at runtime; gives compile-time type inference. (As-built: `() => T`.) */
  readonly [__provider]: T;
}

/** A token identifying an ACCUMULATING capability. Many contributions coexist (§32). */
export interface ExtensionPoint<T> {
  readonly id: string;
  /** phantom — never present at runtime. (As-built: `() => T`.) */
  readonly [__point]: T;
}

/**
 * AS-BUILT (FR-022): work-free token factories. `defineToken` mints a `ProviderRef<T>`; `definePoint`
 * mints an `ExtensionPoint<T>`. Both reject an empty/blank id and freeze the returned token (its id
 * is the kernel's selection key, so it must be immutable). `TOKEN_ID_PATTERN`/`isConventionalTokenId`
 * are an ADVISORY convention check only — they do not change which ids are accepted.
 * (The kernel exposes structurally-identical `providerRef`/`extensionPoint` — see kernel-api.ts.)
 */
export declare function defineToken<T>(id: string): ProviderRef<T>;
export declare function definePoint<T>(id: string): ExtensionPoint<T>;
export declare const TOKEN_ID_PATTERN: RegExp;
export declare function isConventionalTokenId(id: string): boolean;

// ---------------------------------------------------------------------------
// The plugin shape (Listing 14, §31) — three shapes, nothing else required (FR-021)
// ---------------------------------------------------------------------------

export type Mode = 'dev' | 'build' | 'deploy';

export interface ProviderRegistration<T = unknown> {
  ref: ProviderRef<T>;
  /** the implementation, or a factory over the plugin context */
  impl: T | ((ctx: PluginContext) => T);
  /** awilix-style lifetime (§31). default: 'singleton' */
  lifetime?: 'singleton' | 'scoped';
}

export interface Registrar {
  /** Get the accumulator for an extension point; `.add(item)` contributes one. */
  get<T>(point: ExtensionPoint<T>): { add(item: T): void };
}

/**
 * The typed lifecycle bus (§31, §73.1). Each hook declares a kind:
 *   config        — waterfall, deep-merged
 *   *:resolve      — first/bail (the first plugin that answers binds the singleton)
 *   build, deploy  — sequential, awaited
 *   observe        — parallel, fire-and-forget
 */
export interface LifecycleHooks {
  config: (cfg: Config, env: Env) => Partial<Config> | void;
  'repo:resolve': (ctx: ResolveCtx) => RepoBinding | null;
  'model:resolve': (ctx: ResolveCtx) => ModelBinding | null;
  'render:setup': (ctx: SetupCtx) => void;
  'server:setup': (server: Server) => void;
  build: (ctx: BuildCtx) => void | Promise<void>;
  deploy: (ctx: DeployCtx) => void | Promise<void>;
  observe: (event: Event) => void;
}

export interface EverPlugin {
  /** Namespaced name, e.g. "@ever-zero/git-github". The only required field (FR-021). */
  name: string;
  /** Order vs core (Vite-style, §31). */
  enforce?: 'pre' | 'post';
  /** Applicability filter (§31). */
  apply?: Mode | ((cfg: Config, env: Env) => boolean);
  /** (1) provide swappable providers — registry picks one per ref by config (§32). */
  provides?: ProviderRegistration[];
  /** (2) contribute to accumulating extension points — all kept (§32). */
  register?(reg: Registrar): void;
  /** (3) tap typed lifecycle hooks (§73.1). */
  hooks?: Partial<LifecycleHooks>;
}

// ---------------------------------------------------------------------------
// definePlugin — the single typed entry point. Does NO work; infers + validates shape (§73).
// ---------------------------------------------------------------------------

/**
 * The single entry point every plugin uses. A typed identity helper: it returns its argument
 * unchanged, but enforces the EverPlugin shape and supplies type inference for the imported
 * tokens. It performs no lifecycle work itself (FR-020, §73).
 *
 * AS-BUILT (FR-024): the signature is generic — `definePlugin<P extends EverPlugin>(plugin: P): P`
 * — so the exact authored literal flows back to the caller, and it performs ONE cheap guard
 * (throws `TypeError` for a non-object plugin or a missing/empty `name`). No defaults are injected
 * and no hooks run; `definePlugin(x) === x` holds.
 */
export declare function definePlugin<P extends EverPlugin>(plugin: P): P;

// ---------------------------------------------------------------------------
// Known tokens exported by @ever-zero/plugin (interfaces owned by @ever-zero/core).
// Providers (one wins) vs Points (accumulate) — §32 Table 15.
// AS-BUILT (FR-023): provider refs use the `…Ref` suffix and carry the stable ids shown.
// ---------------------------------------------------------------------------

export declare const GitProviderRef: ProviderRef<GitProvider>; // id "ever.git"
export declare const AgentProviderRef: ProviderRef<AgentProvider>; // id "ever.agent" (reuses @ever-zero/core AgentProvider)
export declare const TransformerRef: ProviderRef<Transformer>; // id "ever.transformer"
export declare const RenderEngineRef: ProviderRef<RenderEngine>; // id "ever.render"
export declare const CacheProviderRef: ProviderRef<CacheProvider>; // id "ever.cache"
export declare const AuthProviderRef: ProviderRef<AuthProvider>; // id "ever.auth"
export declare const DeployTargetRef: ProviderRef<DeployTarget>; // id "ever.deploy"
export declare const DataSourceRef: ProviderRef<DataSource>; // id "ever.datasource"

export declare const ProtocolPoint: ExtensionPoint<ProtocolContribution>; // id "ever.protocol"
export declare const RenderKitPoint: ExtensionPoint<RenderKitContribution>; // id "ever.renderkit"
export declare const MiddlewarePoint: ExtensionPoint<MiddlewareContribution>; // id "ever.middleware"
export declare const ObservabilityPoint: ExtensionPoint<ObservabilityContribution>; // id "ever.observability"
export declare const CommandPoint: ExtensionPoint<CommandContribution>; // id "ever.command"

// AS-BUILT (FR-037): agentic-primitive contribution points (027, §16b) — Skills + Tools are
// CONTRIBUTIONS (accumulate, all run), not providers. Item types owned by @ever-zero/core.
export declare const SkillPoint: ExtensionPoint<SkillContribution>; // id "ever.skill"
export declare const ToolPoint: ExtensionPoint<ToolContribution>; // id "ever.tool"

// --- placeholder capability interfaces (owned by @ever-zero/core; shown for the contract only) ---
export interface GitProvider {}
export interface AgentProvider {}
export interface Transformer {}
export interface RenderEngine {}
export interface CacheProvider {}
export interface AuthProvider {}
export interface DeployTarget {}
export interface DataSource {}
export interface ProtocolContribution { path: string; build: (...a: unknown[]) => unknown }
export interface RenderKitContribution {}
export interface MiddlewareContribution {}
export interface ObservabilityContribution { name: string; emit: (e: Event) => void }
export interface CommandContribution {}
// AS-BUILT (FR-037): agentic contribution item types (027). Authoritative shapes owned by @ever-zero/core.
export interface SkillContribution {}
export interface ToolContribution {}

// ---------------------------------------------------------------------------
// AS-BUILT cross-cutting re-exports (documented here; authored in sibling features).
//
// FR-037 (agentic primitives, 027 / §16b): @ever-zero/plugin also re-exports the authoring helpers
//   `defineSkill`, `defineTool`, the StopCondition builders (`stepCountIs`, `hasToolCall`,
//   `isLoopFinished`, `defaultStopCondition`) and the Skills/Memory/Tools + `AgenticGenOpts`
//   types. Work-free; vendor-free (AI-SDK shapes mirrored structurally).
//
// FR-038 (execution placement, 026 / §58): @ever-zero/plugin also re-exports the placement policy
//   unions (`ExecutionPlacement`, `ClientBoundary`, `ClientExecution`, `ExecutionProfileName`),
//   the `PlacementPolicy`/`PlacementOptIn`/`PlacementFloor` shapes, the `PLACEMENT_FLOOR` /
//   `DEFAULT_EXECUTION_PLACEMENT` constants and frozen runtime mirrors, and the work-free
//   `definePlacementOptIn`/`definePlacementPolicy` helpers. An iframe is never a representable
//   boundary (the no-iframe rule; consistent with FR-018, NFR-004).
//
// These are intentionally NOT re-declared in full here (their authoritative contracts live in
// 026/027); this block records that the seam surfaces through @ever-zero/plugin.
// ---------------------------------------------------------------------------

// --- ambient context/config types (owned by @ever-zero/core; placeholders for the contract) ---
export interface Config {}
export interface Env {}
export interface PluginContext { auth?: unknown; cache: { write(k: string, v: unknown): void } }
export interface ResolveCtx {}
export interface RepoBinding {}
export interface ModelBinding {}
export interface SetupCtx {}
export interface Server {}
export interface BuildCtx { outputMode: string; cache: { write(k: string, v: unknown): void } }
export interface DeployCtx {}
export interface Event {}
