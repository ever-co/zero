/**
 * The `0 ui [path]` command (CLI table; FR-001/FR-002).
 *
 * Resolves the workspace from `[path]` / `"."` / cwd, checks identity through the vendor-free
 * `EverAuthAdapter`, boots the local server, opens the browser, and returns the `ServedDashboard`.
 * It is CONTRIBUTED to the kernel's `CommandPoint` (it does not edit `apps/cli`); `ever.plugin.ts`
 * registers it.
 *
 * FR-013: `0 login` is NOT a hard prerequisite — "prompt, don't hard-block":
 * an unauthenticated user still gets the dashboard shell with a clear sign-in affordance (read-only
 * views derive from local YAML; GitHub ops require the token).
 *
 * FR-002: a non-workspace path surfaces a clear error AND (when the caller
 * supplies an interactive `confirm` + an `initWorkspace`) offers to initialise one — the user decides.
 */
import { composeAuthorizationPorts, hostedAuthorizationPort } from '../server/authorize.js';
import type { AuthorizationPort } from '../server/authorize.js';
import { DashboardAuth } from '../auth/adapter.js';
import type { EverAuthAdapter } from '../auth/contract.js';
import { resolveWorkspace, WorkspaceResolutionError } from '../workspace/resolve-workspace.js';
import type { ResolvedWorkspace } from '../workspace/resolve-workspace.js';
import { parseProjectSpec, singleProjectFromDataRepo } from '../model/single-project.js';
import { serve } from '../server/serve.js';
import type { ServedDashboard, ServeOptions } from '../server/serve.js';
import { createDashboardEngine } from '../render/dashboard-engine.js';
import type { PageProviderBindings, UiSurfaceContribution } from '../render/page-registry.js';
import { deploymentsSurfaceContribution } from '../surface/deployments-page.js';
import { createLocalDeploymentsReadPort } from '../surface/local-deployments.js';
import { createDefaultDomainsProvider } from '../surface/default-domains-provider.js';
import { openBrowser } from './open-browser.js';
import { join } from 'node:path';

/** The `DeploymentsProviderRef` token id the creds-free local binding answers (049 FR-024). */
const DEPLOYMENTS_REF_ID = 'ever.deployments';
/** The `DomainsProviderRef` token id the creds-free local binding answers (052 FR-018). */
const DOMAINS_REF_ID = 'ever.domains';

/** Options selecting which creds-free defaults compose into the bindings (all additive). */
export interface DefaultProviderBindingOptions {
  /**
   * The resolved workspace when `0 ui` serves a REGISTRY (workspace mode). Present ⇒ the default
   * `ever.domains` binding is wired WITH {@link createRegistryDomainsMirror}, so an attach through
   * the served Domains page mirrors the verified NAME into `projects/<id>.yml` `deploy.domains` as a
   * reviewable Git diff (052 FR-008). Absent (single-project / cwd mode) ⇒ the domains default stays
   * the plugin's static `provides` binding (store-only) and nothing is added here (byte-identical).
   */
  readonly workspace?: ResolvedWorkspace;
}

/**
 * Compose the host's provider bindings with the CREDS-FREE LOCAL DEFAULTS the dashboard ships
 * (049 FR-024 / 052 FR-008 via 048 FR-032): the `'ever.deployments'` ref binds the local
 * `ever.output/deployments.json` read port so a project with recorded deploys SEES its history in
 * `0 ui` with zero credentials; in WORKSPACE mode the `'ever.domains'` ref binds a mirror-wired
 * default provider so an attach through the served Domains page lands the verified NAME in the
 * project's registry entry (`deploy.domains`) as a reviewable Git diff (FR-008) — the leg that was
 * implemented + tested but never engaged by any shipped runtime path. A caller-supplied binding for
 * the same ref WINS (a hosted provider replaces the default behind the same token — Principle 8); a
 * caller-supplied bindings FUNCTION is consulted first and falls through to the defaults for refs it
 * does not answer.
 */
export function withDefaultProviderBindings(
  root: string,
  supplied?: PageProviderBindings,
  options: DefaultProviderBindingOptions = {},
): PageProviderBindings {
  const defaults: Record<string, unknown> = {
    [DEPLOYMENTS_REF_ID]: createLocalDeploymentsReadPort(root),
  };
  // 052 FR-008: engage the registry mirror ONLY in workspace mode — bind the default DomainsProvider
  // with `{ file, workspace }` so `createDefaultDomainsProvider` wires `createRegistryDomainsMirror`
  // and attach/detach write `projects/<id>.yml` `deploy.domains`. The `.ever/domains.json` file lives
  // at the workspace root (the same path the CLI verbs' registry-less fallback uses), so the served
  // page and the `0 domains` verbs share ONE pool.
  if (options.workspace !== undefined) {
    defaults[DOMAINS_REF_ID] = createDefaultDomainsProvider({
      file: join(root, '.ever', 'domains.json'),
      workspace: options.workspace,
    });
  }
  if (supplied === undefined) return defaults;
  if (typeof supplied === 'function') {
    return (refId: string, plugin: string): unknown => {
      try {
        const fromHost = supplied(refId, plugin);
        if (fromHost !== undefined) return fromHost;
      } catch {
        /* a throwing host source degrades to the defaults (fail-soft, 048 FR-032). */
      }
      return defaults[refId];
    };
  }
  return { ...defaults, ...supplied };
}

/**
 * Ensure the package's OWN Deployments contribution is folded even when the host threaded no
 * kernel-accumulated contributions (a standalone `runUiCommand`, 049 FR-014). Deduped by page id —
 * when the kernel path already delivered the deployments pages, nothing is appended (the registry
 * would reject the duplicate id anyway; this keeps the fold diagnostics clean).
 */
export function withDefaultSurfaceContributions(
  supplied?: readonly UiSurfaceContribution[],
): readonly UiSurfaceContribution[] {
  const contributions = [...(supplied ?? [])];
  const hasDeployments = contributions.some((c) => c.pages.some((p) => p.id === 'deployments'));
  if (!hasDeployments) contributions.push(deploymentsSurfaceContribution());
  return contributions;
}

/** Arguments the `0 ui` verb accepts. */
export interface UiCommandArgs {
  /** Implicit cwd (`0 ui`, `0 ui .`) or explicit (`0 ui ./workspace`). */
  readonly path?: string;
  /**
   * Single-project mode (`0 ui --project github:acme/jobs`): serve ONE data repo with no workspace
   * registry. A `host:owner/repo` (or bare `owner/repo`, host → github) spec. When present, the
   * workspace path is ignored. Additive — absent → the existing workspace behaviour is unchanged.
   */
  readonly project?: string;
  /** Preferred port (default: walk from 7017). */
  readonly port?: number;
  /** Skip launching a browser (print the URL only). */
  readonly noOpen?: boolean;
}

/**
 * The HOSTED mode (Ever One parity R73/R101): a platform runs `0 ui` and calls its JSON API
 * server-side. It supplies the token it will present (a FIXED token — never minted, never printed)
 * and an `AuthorizationPort` that maps ITS per-request identity (headers) to a `ViewerScope`. The
 * port is COMPOSED with any host-supplied one, so it can only narrow. In this mode the dashboard is
 * token-gated on all interfaces (`lan-token`), never opens a browser, and never logs its token.
 */
export interface HostedUiOptions {
  /** The platform's token (e.g. Ever One `EVER_UI_TOKEN`) — at least 32 characters. */
  readonly token: string;
  /** The platform's narrowing port (e.g. Ever One's `x-ever-project` / `x-ever-viewer` port). */
  readonly authorizationPort: AuthorizationPort;
  /** The port to listen on (e.g. the platform's `PORT`), unless `--port` was given. */
  readonly port?: number;
}

/** What the resolved plugin context supplies the command. */
export interface UiCommandDeps {
  /** The auth adapter resolved behind AuthProviderRef (vendor-free). */
  readonly auth: EverAuthAdapter;
  /** Override the cwd (tests). */
  readonly cwd?: string;
  /** Extra serve options (binding/spawner overrides in tests). */
  readonly serveOptions?: Partial<Omit<ServeOptions, 'workspace' | 'port'>>;
  /**
   * The KERNEL-RESOLVED dashboard render engine (019 FR-017/FR-018): the provider a host/plugin bound
   * behind `DashboardRenderEngineRef` (`ever.dashboard-render`), threaded down from `0 ui`. It is the
   * MIDDLE tier of the served-engine precedence — a host-EXPLICIT {@link serveOptions}`.renderEngine`
   * still wins over it, and when BOTH are absent the native {@link createDashboardEngine} floor is
   * used. DISTINCT from kit-html's `RenderEngineRef` (`ever.render`): the dashboard catalog is not the
   * app catalog. Absent ⇒ the precedence collapses to host-explicit-or-native (byte-identical to
   * before — additive). Typed loosely (the `RenderEngine` seam) because the kernel resolves it as the
   * generic capability; it is used only as a {@link ServeOptions.renderEngine}.
   */
  readonly dashboardRenderEngine?: ServeOptions['renderEngine'];
  /** Sink for user-facing lines (default: console.log). */
  readonly log?: (line: string) => void;
  /** The hosted mode (see {@link HostedUiOptions}); absent ⇒ the local dashboard, unchanged. */
  readonly hosted?: HostedUiOptions;
  /**
   * Interactive yes/no prompt (the CLI's readline confirm). When ABSENT, a non-workspace path
   * surfaces the typed error as before; when present ALONGSIDE {@link initWorkspace}, `0 ui` offers
   * to initialise a workspace on a resolution failure (FR-002).
   */
  readonly confirm?: (question: string) => Promise<boolean>;
  /**
   * Scaffold a new ever-workspace at the given root (the CLI wires the create-ever-zero on-ramp). Offered
   * ONLY together with {@link confirm}; keeps this plugin decoupled from `apps/create-ever-zero`.
   */
  readonly initWorkspace?: (root: string) => Promise<void>;
}

/** The result of running `0 ui`: the served dashboard + the resolved identity (may be null). */
export interface UiCommandResult {
  readonly dashboard: ServedDashboard;
  readonly authenticated: boolean;
  /** `true` when the HOSTED mode was applied (the CLI checks it — a plugin that ignored it must not pass). */
  readonly hosted?: boolean;
  /**
   * Whether a browser opener was actually launched (`false` when headless, `--no-open`, or a
   * non-web URL). Additive — existing callers that ignore it are unaffected.
   */
  readonly browserOpened: boolean;
}

/**
 * Run `0 ui [path]`. Resolves + validates the workspace (throws a distinct `WorkspaceResolutionError`
 * when it is not an ever-workspace), boots the server, and opens the browser.
 */
export async function runUiCommand(
  args: UiCommandArgs,
  deps: UiCommandDeps,
): Promise<UiCommandResult> {
  const log = deps.log ?? ((line: string) => console.log(line));

  // 1. Single-project mode (`0 ui --project <repo>`): parse the data-repo spec, skip the workspace
  //    registry entirely, and build a headless SingleProjectModel. A malformed spec throws a legible
  //    error. Workspace mode (no `--project`) is unchanged below.
  const singleProject = args.project
    ? singleProjectFromDataRepo({
        name: parseProjectSpec(args.project).repo,
        dataRepo: parseProjectSpec(args.project),
      })
    : undefined;

  // 2. Resolve + validate the workspace (workspace mode only). A non-workspace path throws a distinct,
  //    legible error; when the caller supplied an interactive `confirm` + an `initWorkspace`, OFFER to
  //    scaffold one and re-resolve, rather than only erroring (FR-002).
  let workspace: ResolvedWorkspace | undefined;
  if (!singleProject) {
    try {
      workspace = resolveWorkspace(args.path, deps.cwd);
    } catch (err) {
      if (!(err instanceof WorkspaceResolutionError)) throw err;
      log(err.message); // surface the guidance first
      if (!deps.confirm || !deps.initWorkspace) throw err; // non-interactive: error as before
      const proceed = await deps.confirm(`Initialize a new ever-workspace at ${err.path}? [y/N]`);
      if (!proceed) throw err;
      await deps.initWorkspace(err.path);
      workspace = resolveWorkspace(err.path, deps.cwd); // re-resolve the freshly-initialised workspace
    }
  }

  // 3. Identity check (vendor-free). We do NOT hard-block on missing identity (FR-013 pending).
  const dashAuth = new DashboardAuth(deps.auth);
  const user = await dashAuth.currentUser();
  if (!user) {
    log('You are not signed in. Run `0 login` to enable GitHub actions; read-only views still work.');
  } else {
    log(`Signed in as ${user.handle ?? user.displayName ?? user.id}.`);
  }

  // 4. Boot the local server — single-project (a model) or workspace (a registry). The 049
  //    creds-free defaults compose UNDER any host-supplied options: the deployments pages are
  //    contributed (deduped by id) and the local `ever.output/deployments.json` read port is bound
  //    behind `'ever.deployments'` so `ctx.resolve(DeploymentsProviderRef)` answers with zero
  //    credentials (FR-024); a host-supplied binding for the same ref wins (Principle 8).
  // 052 FR-008 / 049 FR-024 (defect: binding root): the creds-free local read ports + the domains
  // registry mirror must be rooted at the WORKSPACE ROOT, not the process cwd — otherwise `0 ui
  // ./workspace` (run from elsewhere) reads `<process-cwd>/ever.output/...` and the workspace's own
  // deploy history / domains pool are invisible. Prefer `workspace.root` when serving a registry.
  const bindingRoot = workspace?.root ?? deps.cwd ?? process.cwd();
  const serveOpts: ServeOptions = {
    ...(singleProject ? { model: singleProject } : { workspace: workspace! }),
    ...deps.serveOptions,
    // 019 FR-010/FR-017/FR-018: serve the dashboard THROUGH a `RenderEngine` over the runtime tiers +
    // cache, chosen by an explicit 3-level precedence (all lower the DashboardNode catalog — see
    // dashboard-engine.ts; NEVER kit-html's `RenderEngineRef`, which validates a DIFFERENT catalog):
    //   1. HOST-EXPLICIT `deps.serveOptions.renderEngine` — a caller that injected a concrete engine
    //      (e.g. a test, or a host wiring a bespoke DashboardNode projector) wins outright.
    //   2. KERNEL-RESOLVED `deps.dashboardRenderEngine` — the provider a host/plugin bound behind the
    //      dedicated `DashboardRenderEngineRef` (`ever.dashboard-render`) token, threaded down from
    //      `0 ui` (the swap seam: `provides` it to replace the projector without touching callers).
    //   3. The native `createDashboardEngine()` floor — the always-present creds-free default; its
    //      lowering reuses the audited `projectDashboardHtml`, so the served bytes are byte-identical
    //      to the prior fallback for the same view + assets. The gain over the hand-rolled serializer
    //      is cache-first provenance (a real request-time Ever Zero render); the gain of tiers 1-2 is
    //      provider-resolvability + swappability. Passing NO engine at any tier still yields a render.
    renderEngine:
      deps.serveOptions?.renderEngine ?? deps.dashboardRenderEngine ?? createDashboardEngine(),
    surfaceContributions: withDefaultSurfaceContributions(deps.serveOptions?.surfaceContributions),
    // Pass the resolved workspace so the domains default engages the FR-008 registry mirror in
    // workspace mode (single-project mode leaves the static store-only binding untouched).
    providerBindings: withDefaultProviderBindings(bindingRoot, deps.serveOptions?.providerBindings, {
      ...(workspace !== undefined ? { workspace } : {}),
    }),
    ...(args.port !== undefined ? { port: args.port } : deps.hosted?.port !== undefined ? { port: deps.hosted.port } : {}),
    // HOSTED (R73/R101): the platform's fixed token gates every request (all interfaces — the
    // platform calls server-side), and its port is composed with any host-supplied one — narrow-only.
    // The platform's port runs FIRST (its cheap header check denies early), then any host port; the
    // hosted guard makes the result exactly one project + project pages only (R73), API-only serving.
    ...(deps.hosted !== undefined
      ? {
          access: { mode: 'lan-token' as const, token: deps.hosted.token },
          authorizationPort: hostedAuthorizationPort(
            composeAuthorizationPorts(deps.hosted.authorizationPort, deps.serveOptions?.authorizationPort),
          ),
          apiOnly: true,
        }
      : {}),
  };
  const dashboard = await serve(serveOpts);

  // 4. Open the browser (no-op in headless/CI or when --no-open). HOSTED: never open one, and never
  //    print the token — the URL goes to the job log, which the platform may surface (R73).
  if (deps.hosted !== undefined) {
    log(`Dashboard serving on port ${dashboard.port} (token-gated, hosted)`);
    return { dashboard, authenticated: user !== null, browserOpened: false, hosted: true };
  }
  log(`Dashboard serving at ${dashboard.url}`);
  const browserOpened = args.noOpen ? false : await openBrowser(dashboard.url);

  return { dashboard, authenticated: user !== null, browserOpened };
}
