/**
 * @ever-zero/plugin-ui — the optional dashboard plugin, wired via `definePlugin()` (§72.8, §73).
 *
 * This is the ONLY kernel-facing wiring — no core edit. The plugin:
 *   • CONTRIBUTES the `0 ui` command to the kernel's `CommandPoint` (an accumulating point, §32).
 *   • THREADS the kernel-accumulated `UiSurfacePoint` page contributions from the command's
 *     invocation context into `serve({ surfaceContributions })` (048 FR-003/FR-004) — so a page
 *     another plugin contributed is folded in after the built-ins and actually routes on `0 ui`.
 *   • DEPENDS on `AuthProviderRef` (the vendor-free `EverAuthAdapter`) — it provides NO provider of
 *     its own; exactly one auth provider wins per deployment (Better Auth local / Clerk hosted).
 *   • Declares its least-privilege `needs` in the package.json `ever` manifest (fs/github/pty),
 *     read by the kernel WITHOUT executing this module (§73.2).
 *
 * Removing the plugin leaves the core unchanged (FR-001/FR-015/FR-016): the command simply stops
 * being contributed.
 */
import type { HostedUiOptions } from './command/ui-command.js';
import { join } from 'node:path';

import { CommandPoint, DomainsProviderRef, UiSurfacePoint, definePlugin } from '@ever-zero/plugin';
import type {
  CommandContribution,
  PluginContext,
  Registrar,
  UiSurfaceContribution as KernelUiSurfaceContribution,
} from '@ever-zero/plugin';
import { deploymentsSurfaceContribution } from './surface/deployments-page.js';

import { PluginAdminProviderRef, createLocalPluginAdmin } from '@ever-zero/plugin-admin';

import { everAuthAdapterFrom } from './auth/tokens.js';
import { createDefaultDomainsProvider } from './surface/default-domains-provider.js';
import { domainsSurfaceContribution } from './surface/domains-page.js';
import { pluginsSurfaceContribution } from './surface/plugins-page.js';
import { secretsSurfaceContribution } from './render/secrets-page.js';
import { sandboxSurfaceContribution } from './render/sandbox-page.js';
import type { ResolvedAuthLike } from './auth/tokens.js';
import type { EverAuthAdapter } from './auth/contract.js';
import { runUiCommand } from './command/ui-command.js';
import type { UiCommandArgs, UiCommandDeps } from './command/ui-command.js';
import type { UiSurfaceContribution } from './render/page-registry.js';
import { UI_MANIFEST } from './manifest.js';

/**
 * The runtime context the kernel hands a command at invocation. The `auth` field carries the
 * resolved auth provider (behind `AuthProviderRef`); we adapt it to the small `EverAuthAdapter`.
 * Typed loosely because the kernel's concrete command-invocation context is owned upstream.
 */
interface UiCommandRuntimeContext {
  readonly args?: UiCommandArgs;
  readonly auth?: ResolvedAuthLike | EverAuthAdapter;
  readonly cwd?: string;
  /**
   * Kernel-accumulated `UiSurfacePoint` page contributions the invoker (the CLI's `0 ui` bridge)
   * threads through (048 FR-003/FR-004). Structurally the kernel's loose `UiSurfaceContribution`
   * twin from `@ever-zero/plugin` (whose `project(ctx)` returns `unknown` by design); narrowed to this
   * package's concrete shape below. Absent/empty ⇒ built-ins only (048 FR-009, unchanged).
   */
  readonly surfaceContributions?: readonly unknown[];
  /**
   * Boot-resolved page-provider bindings (`ref.id → provider instance`) the invoker threads
   * through (048 FR-032; 052 FR-020) so a contributed page's `ctx.resolve(ref)` reaches the SAME
   * provider the kernel bound at boot — e.g. `ever.domains`, the creds-free default
   * `DomainsProvider` this plugin provides (052 FR-018). Absent/empty ⇒ every ref unbound and
   * pages render their honest empty states (unchanged).
   */
  readonly providerBindings?: Readonly<Record<string, unknown>>;
  /**
   * The HOSTED mode a platform supplies when it runs `0 ui` (Ever One parity R101): its fixed token
   * + its narrowing `AuthorizationPort` (+ optional port). Validated structurally before use; absent
   * ⇒ the local dashboard (unchanged).
   */
  readonly hosted?: unknown;
  /**
   * The kernel-resolved DASHBOARD render engine (019 FR-017/FR-018) the invoker threads through: the
   * provider bound behind `DashboardRenderEngineRef` (`ever.dashboard-render`). Passed into
   * `runUiCommand` as `deps.dashboardRenderEngine` so it becomes the served `renderEngine` UNLESS a
   * host explicitly supplied one — the ui-command falls back to the native `createDashboardEngine`
   * when it is absent. Typed loosely (the kernel resolves the generic `RenderEngine` capability).
   */
  readonly dashboardRenderEngine?: unknown;
}

/** Keep only well-formed `{ plugin, pages[] }` contributions (a malformed item never reaches the fold). */
function asSurfaceContributions(
  items: readonly unknown[] | undefined,
): readonly UiSurfaceContribution[] {
  if (!Array.isArray(items)) return [];
  return items.filter(
    (c): c is UiSurfaceContribution =>
      c != null &&
      typeof (c as UiSurfaceContribution).plugin === 'string' &&
      Array.isArray((c as UiSurfaceContribution).pages),
  );
}

/** Structural check: does `auth` expose BOTH `EverAuthAdapter` operations as functions? */
function isEverAuthAdapter(auth: unknown): auth is EverAuthAdapter {
  return (
    auth != null &&
    typeof (auth as EverAuthAdapter).getCurrentUser === 'function' &&
    typeof (auth as EverAuthAdapter).getGitHubToken === 'function'
  );
}

/** Narrow an unknown resolved-auth value to the `EverAuthAdapter` the command needs. */
function asEverAuthAdapter(auth: UiCommandRuntimeContext['auth']): EverAuthAdapter {
  // A value already exposing both contract operations is used directly; anything else (a base
  // `AuthProvider`-shaped value, a partial shape, or undefined) is adapted so token requests
  // fail CLOSED rather than blowing up later when a missing operation is invoked.
  if (isEverAuthAdapter(auth)) return auth;
  return everAuthAdapterFrom(auth as ResolvedAuthLike | undefined);
}

/** A structurally valid hosted-mode bag (token string + an `authorize` function). */
function isHostedUiOptions(v: unknown): v is HostedUiOptions {
  if (v === null || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  const port = o['authorizationPort'] as { authorize?: unknown } | undefined;
  return typeof o['token'] === 'string' && typeof port?.authorize === 'function';
}

/** The `0 ui` command contribution placed on `CommandPoint`. */
export const uiCommandContribution: CommandContribution = {
  name: 'ui',
  run: async (...invocationArgs: unknown[]): Promise<unknown> => {
    const ctx = (invocationArgs[0] ?? {}) as UiCommandRuntimeContext;
    const auth = asEverAuthAdapter(ctx.auth);
    // Thread the kernel-accumulated UiSurfacePoint contributions into serve() (048 FR-003/FR-004 —
    // a page another plugin contributed is folded in AFTER the built-ins and actually ROUTES).
    const surfaceContributions = asSurfaceContributions(ctx.surfaceContributions);
    // Thread the boot-resolved provider bindings into serve()'s PageDataResolver seam (048 FR-032;
    // 052 FR-020) — the Domains page's ctx.resolve(DomainsProviderRef) reaches the SAME provider
    // the kernel bound, so `0 ui` renders the REAL tracked pool, never a permanently-unbound state.
    const providerBindings =
      ctx.providerBindings && typeof ctx.providerBindings === 'object' ? ctx.providerBindings : undefined;
    const serveExtras = {
      ...(surfaceContributions.length > 0 ? { surfaceContributions } : {}),
      ...(providerBindings ? { providerBindings } : {}),
    };
    // 019 FR-017/FR-018: thread the kernel-resolved DASHBOARD render engine (bound behind
    // `DashboardRenderEngineRef`) as a DISTINCT dep — NOT into `serveExtras` — so the ui-command's
    // 3-level precedence stays honest (host-explicit serveOptions.renderEngine wins over it; the
    // native createDashboardEngine is the floor when both are absent). Absent ⇒ byte-identical to before.
    const dashboardRenderEngine =
      ctx.dashboardRenderEngine != null ? ctx.dashboardRenderEngine : undefined;
    // Ever One parity R101: a hosting platform's token + narrowing port (the `0` CLI fills this when
    // the platform runs `0 ui`, e.g. from @ever-zero/deploy-ever for Ever One). Absent ⇒ the local dashboard.
    // A malformed bag FAILS (never a silent fall back to the local dashboard the platform did not ask for).
    if (ctx.hosted !== undefined && !isHostedUiOptions(ctx.hosted)) {
      throw new Error('0 ui: the hosted mode needs { token, authorizationPort } — refusing to serve without it');
    }
    const hosted = ctx.hosted as HostedUiOptions | undefined;
    const result = await runUiCommand(ctx.args ?? {}, {
      auth,
      ...(ctx.cwd ? { cwd: ctx.cwd } : {}),
      ...(hosted !== undefined ? { hosted } : {}),
      ...(Object.keys(serveExtras).length > 0 ? { serveOptions: serveExtras } : {}),
      ...(dashboardRenderEngine !== undefined
        ? { dashboardRenderEngine: dashboardRenderEngine as UiCommandDeps['dashboardRenderEngine'] }
        : {}),
    });
    return result;
  },
};

/** The plugin instance. `definePlugin` is a typed identity helper — no work happens here (§73). */
const uiPlugin = definePlugin({
  name: UI_MANIFEST.name,
  // Optional, removable plugin: it runs in dev (to open the dashboard) and contributes a command.
  register(reg: Registrar): void {
    reg.get(CommandPoint).add(uiCommandContribution);
    // 049 FR-014 (I7): CONTRIBUTE the Deployments + detail pages through the kernel's
    // `UiSurfacePoint` — the accumulated contribution is threaded back into `serve()` and folded
    // into the `DashboardPageRegistry` AFTER the built-ins (no serve.ts router edit). The pages
    // carry `nav: { group: 'Project', label: 'Deployments' }` so `0 ui` routes AND lists them.
    // The kernel's loose `UiSurfaceContribution` twin lines up structurally with this package's
    // concrete shape (its `project(ctx)` returns `unknown` by design).
    reg
      .get(UiSurfacePoint)
      .add(deploymentsSurfaceContribution() as unknown as KernelUiSurfaceContribution);
    // 052-domains FR-019: CONTRIBUTE the Domains page(s) through the kernel's UiSurfacePoint —
    // never by editing serve.ts's router. serve() folds contributions AFTER the built-ins
    // (048 FR-004/FR-006), so `0 ui` routes /domains + /domains/<name> and composes the
    // `Project → Domains` nav chrome (048 FR-033).
    reg.get(UiSurfacePoint).add(domainsSurfaceContribution);
    // 051-secrets-providers FR-019: CONTRIBUTE the "Ever Zero Secrets" page through the same
    // UiSurfacePoint (folded AFTER the built-ins) with nav { group: 'Project', label: 'Ever Zero
    // Secrets' } — `0 ui` routes /secrets, composes the nav chrome (048 FR-033), and
    // `GET /_ever/api/v1/pages` lists it with its plugin attribution (048 FR-024). Data rides
    // ctx.resolve(SecretsProviderRef) (FR-020): a `list`-capable winner renders REAL masked
    // SecretMeta[]; anything else the honest `table.emptyText` empty state — never a value.
    reg.get(UiSurfacePoint).add(secretsSurfaceContribution);
    // 053-plugin-management FR-027: CONTRIBUTE the "Plugins" list + detail pages through the same
    // UiSurfacePoint (folded AFTER the built-ins) with nav { group: 'Project', label: 'Plugins' }
    // — `0 ui` routes /plugins (+ /plugins/<name>), composes the nav chrome, and
    // `GET /_ever/api/v1/pages` lists them (048 FR-024). Data rides
    // ctx.resolve(PluginAdminProviderRef) (FR-029): the creds-free local default renders the REAL
    // census via its sync listSnapshot(); an unbound ref degrades to the honest FR-026
    // `table.emptyText` first-run state — never a "not provisioned" error.
    reg.get(UiSurfacePoint).add(pluginsSurfaceContribution);
    // 054-server-sandbox-providers FR-014: CONTRIBUTE the "Sandbox" page through the same
    // UiSurfacePoint (folded AFTER the built-ins) with nav { group: 'Project', label: 'Sandbox' }
    // — `0 ui` routes /sandbox, composes the nav chrome (048 FR-033), and
    // `GET /_ever/api/v1/pages` lists it with its plugin attribution (048 FR-024). Data rides
    // ctx.resolve(SandboxProviderRef) (FR-015): a resolved provider renders the ACTIVE backend
    // (node:vm for the OSS floor) + the availability table (isCommercialOptInBackend flag); an
    // unbound ref degrades to the honest FR-016 `table.emptyText` first-run state — never a
    // "not provisioned" error; the managed token appears BY NAME + masked only (NFR-002).
    reg.get(UiSurfacePoint).add(sandboxSurfaceContribution);
  },
  // 052-domains FR-018: bind the CREDS-FREE DEFAULT DomainsProvider (the @ever-zero/core local store
  // over nodeDnsResolver()) so `0 domains add/verify/attach` and the Domains page work with
  // ZERO cloud credentials — verify stays gated on a REAL DNS match (never fabricated, NFR-002).
  // FILE-BACKED at the CLI's `.ever/domains.json` convention (deploy-ops.ts uses the same path for
  // its registry-less fallback) so the ONE-SHOT verb flow persists across processes AND the
  // Domains page served by `0 ui` sees the SAME pool the verbs wrote (scenario 9 end-to-end).
  // A `domains.provider:` selection swaps in a live provider without touching callers (FR-015);
  // the typed not-provisioned path fires only when such an EXPLICIT selection fails to resolve.
  // (Auth is unchanged: the dashboard still DEPENDS on AuthProviderRef and never supplies one —
  // the kernel resolves it and hands the provider via the command's runtime context.)
  provides: [
    {
      ref: DomainsProviderRef,
      impl: () =>
        createDefaultDomainsProvider({ file: join(process.cwd(), '.ever', 'domains.json') }),
    },
    // 053-plugin-management FR-028: bind the CREDS-FREE DEFAULT PluginAdminProvider (the shared
    // @ever-zero/plugin-admin local-filesystem impl over THIS project's ever.yml + node_modules) so
    // the /plugins page and the `0 plugin` verbs see the REAL census with ZERO cloud credentials
    // — a fresh project lists [] honestly (the FR-026 empty state), never "not provisioned".
    // A hosted impl replaces it behind this SAME token without touching callers (FR-023, P8).
    {
      ref: PluginAdminProviderRef,
      impl: () => createLocalPluginAdmin({ root: process.cwd() }),
    },
  ],
});

/**
 * Build the `EverAuthAdapter` for a given plugin context (the resolved auth provider). Exposed so
 * the host/server can obtain the vendor-free adapter from the kernel-granted context without
 * importing a vendor (FR-012). Returns a fail-closed adapter when no provider was granted.
 */
export function authAdapterFromContext(ctx: Pick<PluginContext, 'auth'>): EverAuthAdapter {
  return asEverAuthAdapter(ctx.auth as UiCommandRuntimeContext['auth']);
}

export default uiPlugin;
export { uiPlugin };
