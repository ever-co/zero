/**
 * @ever-zero/plugin — the `EverPlugin` shape (Listing 14, §31) and the typed lifecycle bus (§73.1).
 *
 * A plugin extends the kernel through at most three shapes, nothing else required (FR-021):
 *   (1) `provides`  — swappable providers; the registry picks ONE per ref by config (§32).
 *   (2) `register`  — contributions to accumulating extension points; all kept (§32).
 *   (3) `hooks`     — typed lifecycle taps (§73.1).
 * Only `name` is required. `definePlugin` enforces this shape (see ./define-plugin).
 */

import type {
  BuildCtx,
  Config,
  DeployCtx,
  Env,
  Event,
  ModelBinding,
  PluginContext,
  RepoBinding,
  ResolveCtx,
  Server,
  SetupCtx,
} from './capabilities.js';
import type { Registrar } from './registrar.js';
import type { ProviderRef } from './tokens.js';

/** Applicability mode (Vite-style, §31). */
export type Mode = 'dev' | 'build' | 'deploy';

/** Awilix-style provider lifetime (§31). `singleton` is the default. */
export type Lifetime = 'singleton' | 'scoped';

/**
 * One provider a plugin contributes for a ref. The registry binds exactly one winner per ref,
 * selected by config via first/bail (FR-003, §32). `impl` may be the implementation directly or
 * a factory over the (least-privilege) plugin context.
 *
 * `T` is inferred from `ref` (a phantom-typed `ProviderRef<T>`), so `impl` is checked against the
 * capability the ref selects — a wrong-shaped impl is a compile error (FR-002).
 */
export interface ProviderRegistration<T = unknown> {
  /** The typed token this provider answers. Imported, never a string (FR-002). */
  ref: ProviderRef<T>;
  /** The implementation, or a factory over the plugin context. */
  impl: T | ((ctx: PluginContext) => T);
  /** Awilix-style lifetime (§31). Default: `'singleton'`. */
  lifetime?: Lifetime;
}

/**
 * The typed lifecycle bus (§31, §73.1). Each hook declares a resolution kind the kernel applies:
 *   - `config`                  — waterfall, deep-merged before selection.
 *   - `repo:resolve` / `model:resolve` — first/bail; the first plugin that answers binds the winner.
 *   - `render:setup` / `server:setup`  — wiring of resolved providers + points.
 *   - `build` / `deploy`        — sequential, awaited, in enforce/apply order.
 *   - `observe`                 — parallel, fire-and-forget side effects only.
 * A plugin taps any subset via `hooks` (`Partial<LifecycleHooks>`).
 */
export interface LifecycleHooks {
  /** Waterfall: contribute a partial config that the kernel deep-merges (FR-007). */
  config: (cfg: Config, env: Env) => Partial<Config> | void;
  /** First/bail: resolve the repo binding; the first non-null answer wins. */
  'repo:resolve': (ctx: ResolveCtx) => RepoBinding | null;
  /** First/bail: resolve the model binding; the first non-null answer wins. */
  'model:resolve': (ctx: ResolveCtx) => ModelBinding | null;
  /** Wire resolved providers + accumulated points for rendering. */
  'render:setup': (ctx: SetupCtx) => void;
  /** Wire the server substrate (Nitro/h3). */
  'server:setup': (server: Server) => void;
  /** Sequential, awaited: transform → bake → emit `ever.output/` (FR-006). */
  build: (ctx: BuildCtx) => void | Promise<void>;
  /** Sequential, awaited: the resolved DeployTarget ships the artifact (FR-006). */
  deploy: (ctx: DeployCtx) => void | Promise<void>;
  /** Parallel, fire-and-forget: telemetry sinks fire, unordered (FR-006). */
  observe: (event: Event) => void;
}

/**
 * An installed package that adds capability through the kernel (Listing 14, §31). Nothing beyond
 * `name` is required (FR-021). A plugin MAY combine any of the three shapes.
 */
export interface EverPlugin {
  /** Namespaced package name, e.g. "@ever-zero/git-github" or "ever-plugin-acme". The only required field. */
  name: string;
  /** Order vs core (Vite-style, §31): `'pre'` runs before core, `'post'` after. */
  enforce?: 'pre' | 'post';
  /** Applicability filter (§31): a mode, or a predicate over (config, env). */
  apply?: Mode | ((cfg: Config, env: Env) => boolean);
  /** (1) Provide swappable providers — the registry picks ONE per ref by config (§32). */
  provides?: ProviderRegistration[];
  /** (2) Contribute to accumulating extension points — all kept (§32). */
  register?(reg: Registrar): void;
  /** (3) Tap typed lifecycle hooks (§73.1). */
  hooks?: Partial<LifecycleHooks>;
}
