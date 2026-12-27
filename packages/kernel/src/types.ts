/**
 * Shared kernel-side type surface.
 *
 * These mirror the authoritative contracts in
 * docs/specs/001-plugin-kernel/contracts/{plugin-surface,kernel-api}.ts so sibling
 * packages line up. The *interfaces* the refs point at (GitProvider, Config, …)
 * are owned by `@ever-zero/core`; the kernel references only their typed tokens and
 * the structural plugin shape (CON-001: no vendor dependency in the kernel).
 *
 * `@ever-zero/plugin` re-exports `definePlugin` + the concrete tokens.
 *
 * D8: the LOOSE ambient context shapes (`Config`/`Env`/`ResolveCtx`/`RepoBinding`/
 * `ModelBinding`/`DeployCtx`/`Event`) that are byte-identical to @ever-zero/core's
 * canonical surface now RE-EXPORT from `@ever-zero/core` (one source, not a fork —
 * @ever-zero/core is already a build-order dependency of the kernel, so this adds no
 * cycle and the kernel still imports nothing from @ever-zero/plugin for these). The
 * kernel's OWN richer copies that DIVERGE — `PluginContext`/`SetupCtx`/`Server`/
 * `BuildCtx` (and `TeardownCtx`) carry REQUIRED kernel-side fields the loose core
 * bases do not — stay LOCAL below and structurally relate to (never re-export)
 * the core base of the same name. The kernel still compiles assignable to/from
 * @ever-zero/plugin's surface.
 */

import type { ProviderRef, ExtensionPoint } from './registry/token.js';
import type { Lifetime } from './registry/lifetime.js';

export type { ProviderRef, ExtensionPoint } from './registry/token.js';
export type { Lifetime } from './registry/lifetime.js';

// --- Ambient context/config types (owned by @ever-zero/core). ---
// D8: these LOOSE shapes are byte-identical to @ever-zero/core's canonical surface, so they re-export it
// instead of restating it (`Config`/`Env`/`ResolveCtx`/`RepoBinding`/`ModelBinding`/`DeployCtx`/`Event`
// are core's index-signature interfaces; the prior local `Record<string, unknown>` aliases are
// mutually assignable, so no consumer breaks). One source, not a fork — @ever-zero/core is already a
// build-order dependency of the kernel, so this adds no import cycle.
//
// They are IMPORTED (so the kernel's OWN richer types below — `PluginContext.config`,
// `LifecycleHooks.config`, `SetupCtx.repo.binding`, … — can reference them in-module under
// `verbatimModuleSyntax`, which does NOT pull a re-exported name into local scope) AND re-exported
// just below so the kernel's public surface is unchanged.
import type {
  Config,
  Env,
  ResolveCtx,
  RepoBinding,
  ModelBinding,
  DeployCtx,
  Event,
} from '@ever-zero/core';

export type {
  Config,
  Env,
  ResolveCtx,
  RepoBinding,
  ModelBinding,
  DeployCtx,
  Event,
} from '@ever-zero/core';

export type Mode = 'dev' | 'build' | 'deploy';

/**
 * The context handed to a provider factory and to hooks. The kernel threads a
 * least-privilege view here (T041) so a plugin only sees its granted resources.
 *
 * D8 — DIVERGENT, stays local (structurally extends @ever-zero/core's loose
 * `PluginContext`): the kernel copy carries REQUIRED kernel-side fields the core
 * base does not — `plugin` (owner name), `config`/`env`, and the `grant`
 * least-privilege view — plus a fuller `boot`. Re-exporting core's would drop
 * those required fields, so it stays the kernel-owned shape; it remains
 * assignable TO core's loose base (every core field is optional there).
 */
export interface PluginContext {
  /** Owning plugin name. */
  plugin: string;
  config: Config;
  env: Env;
  /** Granted resources for this plugin (least privilege, FR-014). */
  grant: ResourceGrantView;
  /**
   * The typed boot context — a real `{ fs, http, dir }` substrate a provider can
   * build a default backend from at LOAD time (e.g. `@ever-zero/git-generic`'s
   * isomorphic-git data-plane). Present only when the host supplied it via
   * `KernelOptions.boot`; absent otherwise so a vendor-free boot still type-checks
   * (the field is additive and optional). The kernel stays vendor-free: `fs`/`http`
   * are typed `unknown` here and structurally narrowed by the consuming plugin.
   */
  boot?: BootContext;
}

/**
 * The host-supplied boot substrate threaded onto every {@link PluginContext}
 * (FR-002, Appendix L.5). A plugin reads `dir`/`fs`/`http` to construct its
 * default backend at boot — e.g. `@ever-zero/git-generic` wires its isomorphic-git
 * data-plane against an explicit fs + http so the same code runs on Node and
 * Deno/edge. The kernel never imports a vendor fs/http client, so the two clients
 * are typed `unknown` and structurally narrowed by the plugin that consumes them.
 */
export interface BootContext {
  /** The working directory a provider clones/reads into (e.g. the project root). */
  dir: string;
  /** The explicit filesystem client (Node `fs`, an in-memory fs, or a Deno shim). */
  fs: unknown;
  /** The explicit HTTP client used for any networked data-plane op. */
  http: unknown;
}

/** The resource handles a plugin is actually allowed to use at the call site. */
export interface ResourceGrantView {
  net: readonly string[];
  fs: readonly string[];
  /** Lazily-resolved secret handles by name (FR-015). */
  secret(name: string): SecretHandle;
}

export interface SecretHandle {
  readonly name: string;
  /** Resolve the value through the injected secrets provider. */
  resolve(): Promise<string | undefined>;
}

// --- Provider registration (plugin-surface.ts §38-44). ---

export interface ProviderRegistration<T = unknown> {
  ref: ProviderRef<T>;
  /** the implementation, or a factory over the plugin context. */
  impl: T | ((ctx: PluginContext) => T);
  /** awilix-style lifetime (§31). default: 'singleton'. */
  lifetime?: Lifetime;
}

/** The accumulator handed for an extension point: `.add(item)` contributes one. */
export interface Accumulator<T> {
  add(item: T): void;
}

export interface Registrar {
  get<T>(point: ExtensionPoint<T>): Accumulator<T>;
}

// --- The typed lifecycle hook map (plugin-surface.ts §58-67; data-model §141-153). ---

export interface LifecycleHooks {
  /** waterfall — deep-merged. */
  config: (cfg: Config, env: Env) => Partial<Config> | void;
  /** first/bail — the first plugin that answers binds the singleton. */
  'repo:resolve': (ctx: ResolveCtx) => RepoBinding | null;
  'model:resolve': (ctx: ResolveCtx) => ModelBinding | null;
  'render:setup': (ctx: SetupCtx) => void;
  'server:setup': (server: Server) => void;
  /** sequential, awaited. */
  build: (ctx: BuildCtx) => void | Promise<void>;
  deploy: (ctx: DeployCtx) => void | Promise<void>;
  /** parallel, fire-and-forget. */
  observe: (event: Event) => void;
  /**
   * sequential, awaited — the INVERSE of `load`. The kernel taps this when a
   * plugin is unloaded (`0 remove <name>`): a plugin disposes whatever it wired
   * up at load/setup (open handles, watchers, registered mounts, background
   * work) so it can be cleanly removed. Mirrors the load phase: `load` brings a
   * plugin's contributions in; `teardown` lets the plugin release them. Run in
   * REVERSE load order and awaited so a plugin's dispose completes before the
   * next one tears down (a plugin must not see a dependency torn down under it).
   */
  teardown: (ctx: TeardownCtx) => void | Promise<void>;
}

/** The plugin shape (Listing 14, §31). `name` is the only required field. */
export interface EverPlugin {
  name: string;
  enforce?: 'pre' | 'post';
  apply?: Mode | ((cfg: Config, env: Env) => boolean);
  provides?: ProviderRegistration[];
  register?(reg: Registrar): void;
  hooks?: Partial<LifecycleHooks>;
}

// --- ctx/binding types (owned by @ever-zero/core). ---
// D8: `ResolveCtx`/`RepoBinding`/`ModelBinding` are byte-identical to @ever-zero/core's canonical surface
// (the prior local `Record<string, unknown>` / index-signature placeholders are mutually assignable),
// so they are imported + re-exported from `@ever-zero/core` in the consolidated block at the top of this
// file (so the in-module `SetupCtx`/`TeardownCtx` references resolve under `verbatimModuleSyntax`),
// not redeclared here.

/**
 * The read-only view of the resolved runtime the kernel hands the setup-phase
 * hooks (`render:setup` / `server:setup`). A setup tap reads the SAME tokens the
 * boot produced — the bound providers + accumulated contributions, the merged
 * config/env/mode, and the resolved repo/model bindings — so it can wire the
 * out-of-scope runtime against real objects rather than the empty `{}` it used to
 * receive (T042). Structural + forward-compatible: the index signature stays so a
 * later @ever-zero/core can add fields without a breaking change.
 */
export interface SetupCtx {
  /**
   * The resolved capability tokens: the bound providers (resolve once) plus every
   * accumulated contribution. `unknown` so the kernel stays vendor-free; the
   * runtime narrows it to its `CapabilityRegistry` view.
   */
  registry: unknown;
  /** The deep-merged, waterfall-resolved configuration. */
  config: Config;
  /** The boot environment. */
  env: Env;
  /** The boot mode. */
  mode: Mode;
  /** The resolved repo binding + the plugin that answered (if any tapped `repo:resolve`). */
  repo?: { plugin: string; binding: RepoBinding };
  /** The resolved model binding + the plugin that answered (if any tapped `model:resolve`). */
  model?: { plugin: string; binding: ModelBinding };
  [key: string]: unknown;
}

/**
 * The server instance handed to `server:setup` (the Nitro/h3 substrate, owned by
 * @ever-zero/runtime). It carries the same resolved {@link SetupCtx} surface so a
 * server-phase plugin sees the bound providers + contributions, plus a `mounts`
 * sink it can register handlers against. Structural placeholder until @ever-zero/runtime
 * supplies the concrete server; the index signature keeps it forward-compatible.
 */
export interface Server extends SetupCtx {
  /**
   * Route/handler registrations the runtime materializes into mounted endpoints.
   * A server-phase plugin pushes its `{ path, handler }` here. Present so the seam
   * is real (not `{}`); the runtime drains it when it builds the h3 app.
   */
  mounts: Array<{ path: string; handler: unknown }>;
}
/**
 * The context handed to the `teardown` hook when a plugin is unloaded (the
 * inverse of the load/setup handoff). It carries the SAME resolved surface the
 * setup phases saw — the bound `registry` (so a plugin can locate and release
 * what it contributed), the merged `config`/`env`/`mode`, and the resolved
 * `repo`/`model` bindings — so a plugin can undo its wiring against real objects
 * rather than guessing. The optional `reason` lets the host say WHY the plugin is
 * being torn down (e.g. `'remove'` for `0 remove <name>`, `'shutdown'` for a
 * full kernel dispose). Structural + forward-compatible: the index signature
 * stays so a later @ever-zero/core can add fields without a breaking change.
 */
export interface TeardownCtx extends SetupCtx {
  /** Why the plugin is being torn down (e.g. `'remove'`, `'shutdown'`). */
  reason?: string;
}

/**
 * D8 — DIVERGENT, stays local (structurally relates to @ever-zero/core's loose
 * `BuildCtx`): the kernel copy is forward-compatible with an OPEN index signature
 * and does NOT require the `cache` field core's `BuildCtx` carries, so the two are
 * not byte-identical. Re-exporting core's would impose a required `cache`, so the
 * kernel keeps its open shape; they share the required `outputMode`.
 */
export interface BuildCtx {
  outputMode: string;
  [key: string]: unknown;
}
// D8: `DeployCtx`/`Event` are byte-identical to @ever-zero/core's canonical surface (the prior local
// `Record<string, unknown>` aliases are mutually assignable to core's index-signature interfaces),
// so they are imported + re-exported from `@ever-zero/core` in the consolidated block at the top of this
// file (so the in-module `LifecycleHooks.deploy`/`observe` references resolve under
// `verbatimModuleSyntax`), not redeclared here.
