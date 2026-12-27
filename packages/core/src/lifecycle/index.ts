/**
 * @ever-zero/core — the canonical CAPABILITY + CONTRIBUTION + LIFECYCLE-CONTEXT contract surface.
 * @ever-zero/core · packages/core/src/lifecycle/index.ts
 *
 * These are the structural shapes the typed capability tokens (`@ever-zero/plugin`'s `tokens.ts`) and the
 * lifecycle hooks (`@ever-zero/plugin`'s `types.ts`, `@ever-zero/kernel`'s `types.ts`) point at:
 *   - the swappable CAPABILITY interfaces (`GitProvider`, `Transformer`, `RenderEngine`,
 *     `CacheProvider`, `AuthProvider`, `DataSource`) — each the target of ONE `ProviderRef`
 *     ("exactly one wins per ref", §32 Table 15);
 *   - the accumulating CONTRIBUTION item interfaces (`ProtocolContribution`, `RenderKitContribution`,
 *     `MiddlewareContribution`, `ObservabilityContribution`, `CommandContribution`) — each the item
 *     type of ONE `ExtensionPoint` ("many contributions coexist, all active", §32 Table 15);
 *   - the ambient CONFIG + LIFECYCLE-CONTEXT types (`Config`, `Env`, `BootContext`, `PluginContext`,
 *     `ResolveCtx`, `RepoBinding`, `ModelBinding`, `SetupCtx`, `Server`, `BuildCtx`, `DeployCtx`,
 *     `Event`) the host threads onto the typed lifecycle bus (§31 Listing 14).
 *
 * D8 (RELOCATED from @ever-zero/plugin): per the design contract (§31, §32) these interfaces are
 * conceptually OWNED by @ever-zero/core; @ever-zero/plugin only owns the typed REFS that SELECT them. They
 * previously lived as standalone-compiling structural placeholders in `packages/plugin/src/
 * capabilities.ts` because moving kernel-/lifecycle-shaped context types into core was the open
 * "kernel ↔ core import direction" decision (plan.md D8). With D8 approved this module is the
 * canonical home — the LOOSE structural shapes land here byte-identically; `@ever-zero/plugin` re-exports
 * them (mirroring the already-landed agentic 027 + placement 026 + DeployTarget 010 migrations), so
 * a plugin author still imports every name from `@ever-zero/plugin` unchanged — only the SOURCE moved.
 * `AgentProvider` (agent seam) and the RICH `DeployTarget` socket already moved separately; this is
 * the remainder of the surface.
 *
 * CYCLE INVARIANT (D8): @ever-zero/core imports NOTHING from @ever-zero/kernel. These are pure structural
 * interfaces — no kernel type, no vendor SDK — so relocating them does NOT create a core → kernel
 * edge. The richer kernel-side copies (`@ever-zero/kernel`'s `PluginContext`/`SetupCtx`/`Server`/`BuildCtx`
 * etc. carry required fields these loose bases do not) legitimately DIVERGE and stay local in the
 * kernel, structurally relating to — never re-exporting — these canonical bases.
 *
 * NO vendor dependency (CON-001, NFR-001, Constitution Principle 8): every type below is a pure
 * structural interface, never an import of a Git host / model SDK / render engine / deploy target.
 * The loose ones stay LOOSE — they are the minimal shapes a ref/point/hook is typed against, not the
 * fuller host contracts (e.g. the git adapters' `GitProviderContract` is a richer host contract that
 * structurally EXTENDS this loose `GitProvider`, and stays in its adapter).
 *
 * See Ever_Framework_Design.pdf §31 (Listing 14), §32 (Table 15); contracts/plugin-surface.ts.
 */

// The Standard Schema a RenderEngine MAY advertise for its valid IR (§13, §55 step 5, feature-004).
// Imported from `@ever-zero/core`'s OWN re-declaration of the spec (`../schema/standard-schema.js`), the
// SAME vendored-as-types source `agent/output.ts` + `agentic/tools.ts` use. This keeps `@ever-zero/core`'s
// `src` with ZERO external runtime imports (only the `@ever-zero/plugin` peer — D4s/FR-016, Constitution
// P8: `@standard-schema/spec` is vendored as TYPES, never imported), while remaining structurally
// identical to `@standard-schema/spec`'s `StandardSchemaV1` so any validator adapter satisfies it.
import type { StandardSchemaV1 } from "../schema/standard-schema.js";

// `Event` is referenced by `ObservabilityContribution.emit` below; it is defined further down in this
// same module. No import needed (same file), but called out so the forward reference is intentional.

// ---------------------------------------------------------------------------
// Swappable capability interfaces — each is the target type of ONE ProviderRef.
// "Exactly one wins per ref" (§32 Table 15). Loose structural contracts.
// ---------------------------------------------------------------------------

/**
 * Reads/writes a Git host (clone, ref resolution, commit). Behind `GitProviderRef`.
 *
 * The optional data-plane + control-plane members are the ADDITIVE widening toward the 008 source-layer
 * `GitProviderContract` (spec 008 T064): a host implements clone/pull/readTree/readBlob/branch/commit/
 * push/dataVersion plus the capability-gated control plane (openPullRequest/manageWebhook/verifyWebhook/
 * reportCheck/manageRelease/createRepo). Signatures are LOOSE here (`unknown`) so `@ever-zero/core` carries no
 * host types; each `git-*` adapter's `GitProviderContract` (re-exported via `@ever-zero/git-core`) is the
 * precise shape. Every member stays optional, so the original `{ resolveRef? }` placeholder and every
 * existing impl are unchanged — adapters may now bind the RICH provider directly (drop the thin wrapper).
 */
export interface GitProvider {
  /** Resolve a ref (branch/tag/sha) to a commit sha for a given repo. */
  resolveRef?(repo: string, ref: string): Promise<string>;
  /** The host id (008 FR-001). */
  readonly id?: string;
  /** The advertised control-plane capabilities (008 FR-004). */
  readonly capabilities?: ReadonlySet<string>;
  // Data-plane (008 FR-002).
  clone?(url: string, ref?: string): Promise<void>;
  pull?(ref?: string): Promise<void>;
  readTree?(ref: string, path?: string): Promise<unknown>;
  readBlob?(ref: string, path: string): Promise<unknown>;
  branch?(name: string, from?: string): Promise<void>;
  commit?(input: unknown): Promise<unknown>;
  push?(branch?: string, opts?: unknown): Promise<void>;
  dataVersion?(ref: string): Promise<unknown>;
  // Control-plane, each capability-gated (008 FR-003/FR-005).
  openPullRequest?(input: unknown): Promise<unknown>;
  manageWebhook?(input: unknown): Promise<unknown>;
  verifyWebhook?(headers: Record<string, string>, body: Uint8Array): boolean | Promise<boolean>;
  reportCheck?(input: unknown): Promise<void>;
  manageRelease?(input: unknown): Promise<unknown>;
  createRepo?(input: unknown): Promise<unknown>;
}

/** Compiles source (the model's output and Ever Zero's own build). Behind `TransformerRef`. */
export interface Transformer {
  /** Transform source text to output text (e.g. Oxc/SWC/esbuild behind the socket). */
  transform?(source: string, opts?: unknown): Promise<{ code: string }> | { code: string };
}

/** Projects a typed render kit to output (Solid/React/Lit). Behind `RenderEngineRef`. */
export interface RenderEngine {
  /** Render an intermediate representation to a string/stream of output. */
  render?(ir: unknown, opts?: unknown): unknown;
  /**
   * The Standard Schema describing the engine's VALID IR — what the runtime's validate gate
   * (§13, §55 step 5, FR-009) checks a plan's `ir` against. OPTIONAL + additive: an engine that
   * advertises one lets the runtime prefer the kit's OWN per-catalog schema over its conservative
   * `DEFAULT_RENDER_KIT_SCHEMA`; an engine that advertises none is unaffected — the runtime keeps
   * using its default (no regression). The richer kit schema is strictly more specific than the
   * default (e.g. it rejects an off-catalog node the default would wave through), so a malformed-for-
   * that-kit IR is rejected at the gate. A `StandardSchemaV1` (Zod/Valibot/ArkType/etc. satisfy it
   * structurally) so no validator vendor is named here (CON-001, NFR-001, §75.3 Constitution P8).
   * See feature-004 (the json-render IR catalog) — the engine owns the IR, core only types the seam.
   */
  schema?: StandardSchemaV1<unknown>;
}

/** The cache-first store consulted before inference (§Principle 4). Behind `CacheProviderRef`. */
export interface CacheProvider {
  get?(key: string): Promise<unknown> | unknown;
  set?(key: string, value: unknown): Promise<void> | void;
}

/** Authentication/identity for a request. Behind `AuthProviderRef`. */
export interface AuthProvider {
  /** Resolve the identity for an incoming request (shape owned by @ever-zero/core). */
  authenticate?(request: unknown): Promise<unknown> | unknown;
}

/**
 * A grounded data source the Agent reads from. Behind `DataSourceRef`.
 *
 * The optional `id`/`operations`/`query`/`import`/`subscribe` members are the ADDITIVE widening toward
 * the 008 source-layer contract (spec 008 T064): a source advertises its id + the operation set it
 * supports and implements any subset of the three ops (query at render, import into the repo, subscribe
 * to an upstream). Signatures are LOOSE here (`unknown`) so `@ever-zero/core` carries no source-layer types;
 * `@ever-zero/source-core` is the precise vendored contract the first-party `source-*` adapters implement.
 * Every member stays optional, so the original `{ fetch? }` shape and every existing impl are unchanged.
 */
export interface DataSource {
  /** Fetch records the runtime grounds generation in (Constitution Principle 5). */
  fetch?(query: unknown): Promise<unknown> | unknown;
  /** The source id (008 FR-011). */
  readonly id?: string;
  /** The advertised operation set — the runtime calls ONLY advertised ops (008 FR-011). */
  readonly operations?: ReadonlySet<string>;
  /** A live read at render time; rows go to grounding, never committed (008 FR-012). */
  query?(request: unknown): Promise<unknown>;
  /** Pull external content into the data repo as FACT files; never code (008 FR-013). */
  import?(opts: unknown): Promise<unknown>;
  /** Re-sync affected content when the upstream fires a change webhook (008 FR-015). */
  subscribe?(event: unknown): Promise<unknown>;
}

// ---------------------------------------------------------------------------
// Accumulating contribution interfaces — each is the item type of ONE ExtensionPoint.
// "Many contributions coexist, all active" (§32 Table 15).
// ---------------------------------------------------------------------------

/** One protocol route (REST/GraphQL/MCP). Accumulates on `ProtocolPoint`. */
export interface ProtocolContribution {
  /** Stable URL the route is mounted at (Constitution Principle 11). */
  path: string;
  /** Builds the route handler. Held to the same policy gate as generated code (FR-018). */
  build: (...args: unknown[]) => unknown;
}

/** A render kit / renderer registration. Accumulates on `RenderKitPoint`. */
export interface RenderKitContribution {
  /** Kit identifier (e.g. "solid", "react", "lit"). */
  name?: string;
}

/** A request-pipeline middleware. Accumulates on `MiddlewarePoint`. */
export interface MiddlewareContribution {
  /** Middleware identifier for ordering/diagnostics. */
  name?: string;
  /** The middleware handler (h3-style). */
  handler?: (...args: unknown[]) => unknown;
}

/** A telemetry/observability sink. Accumulates on `ObservabilityPoint`. */
export interface ObservabilityContribution {
  /** Sink name for attribution. */
  name: string;
  /** Receives an Event; fire-and-forget side effect only (the `observe` phase is parallel). */
  emit: (event: Event) => void;
}

/** A CLI command contribution. Accumulates on `CommandPoint`. */
export interface CommandContribution {
  /** Command name as typed at the `0` CLI. */
  name?: string;
  /** Runs the command. */
  run?: (...args: unknown[]) => unknown;
}

// ---------------------------------------------------------------------------
// Ambient config & lifecycle-context types.
// Loose structural shapes shaped from the contract; the kernel/runtime supply concrete values.
// ---------------------------------------------------------------------------

/** The deep-merged, waterfall-resolved Ever Zero configuration (ever.yml + plugin `config()`). */
export interface Config {
  [key: string]: unknown;
}

/** The resolved environment (process env, mode flags) passed to `apply`/`config`. */
export interface Env {
  [key: string]: unknown;
}

/**
 * The typed boot substrate the host threads onto every {@link PluginContext} as `ctx.boot`
 * (FR-002, Appendix L.5). A provider reads `dir`/`fs`/`http` to construct its default backend at
 * load — e.g. `@ever-zero/git-generic` wires its isomorphic-git data-plane against an explicit fs + http
 * so the same code runs on Node and Deno/edge. NO vendor dependency lives here (CON-001): the two
 * clients are typed `unknown` and structurally narrowed by the plugin that consumes them.
 */
export interface BootContext {
  /** The working directory a provider clones/reads into (e.g. the project root). */
  dir: string;
  /** The explicit filesystem client (Node `fs`, an in-memory fs, or a Deno shim). */
  fs: unknown;
  /** The explicit HTTP client used for any networked data-plane op. */
  http: unknown;
}

/**
 * The context handed to a provider factory (`impl: (ctx) => T`). Exposes the least-privilege
 * surface a provider may touch — granted strictly from the plugin's manifest `needs` (FR-014).
 */
export interface PluginContext {
  /** The resolved auth identity, if the plugin was granted it. */
  auth?: unknown;
  /** A write-through cache handle (cache-first, Constitution Principle 4). */
  cache: { write(key: string, value: unknown): void };
  /**
   * The host-supplied boot substrate `{ fs, http, dir }` (FR-002). A provider builds its default
   * backend from it at load — e.g. `@ever-zero/git-generic`'s isomorphic-git data-plane. Present only
   * when the host supplied it; absent on a creds-free boot, so the provider degrades to its own
   * unconfigured fallback. Additive + optional so existing factories keep compiling.
   */
  boot?: BootContext;
}

/** Context for the `repo:resolve` / `model:resolve` first/bail hooks. */
export interface ResolveCtx {
  [key: string]: unknown;
}

/** The binding a `repo:resolve` winner returns. */
export interface RepoBinding {
  [key: string]: unknown;
}

/** The binding a `model:resolve` winner returns. */
export interface ModelBinding {
  [key: string]: unknown;
}

/** Context for the `render:setup` hook (wires resolved providers + points). */
export interface SetupCtx {
  [key: string]: unknown;
}

/** The server instance handed to `server:setup` (Nitro/h3 substrate). */
export interface Server {
  [key: string]: unknown;
}

/** Context for the sequential `build` phase (transform → bake → emit `ever.output/`). */
export interface BuildCtx {
  /** The deterministic render tier being built for (static/cached/template/synthesis). */
  outputMode: string;
  /** Write-through build cache. */
  cache: { write(key: string, value: unknown): void };
}

/** Context for the sequential `deploy` phase (the resolved DeployTarget ships the artifact). */
export interface DeployCtx {
  [key: string]: unknown;
}

/** A telemetry event delivered to the parallel `observe` phase. */
export interface Event {
  [key: string]: unknown;
}
