/**
 * Serve the dashboard from the LOCAL process (§67). The browser is only the screen.
 *
 * Wires the pieces: read the workspace registry → render the views (render-dashboard) → expose the
 * create-project action (create-project) → on `openProject`, spawn the PTY and create the relay
 * (console/*), upgrading a WebSocket the browser connects to via wterm. Binds loopback-only and
 * token-gates the surface (server/access). No database is touched — every view derives from YAML.
 *
 * The framework's fixed server substrate is Nitro v3 / h3 v2 (Constitution Principle 8). To keep
 * this plugin's surface minimal and avoid pinning Nitro's v3 API, the HTTP/WS binding is an
 * injectable PORT ({@link ServerBinding}) with a `node:http`-backed default; a Nitro/h3 binding can
 * replace it without touching this orchestration. TODO(M2): provide a Nitro v3 `ServerBinding` —
 * deferred: requires pinning the framework's Nitro v3 / h3 v2 substrate API (intentionally not
 * pinned yet); the `node:http`-backed ServerBinding default fills the injectable PORT until then.
 *
 * 048-ui-surface-contributions: `view(route)` resolves through the ordered `DashboardPageRegistry`
 * (built-ins register FIRST, `UiSurfacePoint` contributions fold in after — FR-001/FR-004/FR-006),
 * the `PageDataResolver` populates `ctx.resolve` before each `project(ctx)` (FR-032), and the
 * registry-derived nav chrome is PREPENDED to every served view (`composeNav` — FR-033; the page
 * BODY stays byte-equivalent per FR-002).
 *
 * The CONSUMABLE half (048 FR-017..FR-031): `dispatch` carries a JSON branch for the reserved
 * `/_ever/api/` namespace — BEFORE the HTML fallback, AFTER `access.verify` (invariants I1/I5) —
 * delegating to `./api.js` (`GET /_ever/api/v1/{pages,view,surfaces}`, version-stamped envelopes of
 * the SAME `view(route)` data). An additive `ServeOptions.authorizationPort` maps a request → a
 * `ViewerScope` that NARROWS the page list + project views on BOTH surfaces (default allow-all =
 * today's behaviour; `null`/throw/reject ⇒ 403 deny, fail closed — FR-028/FR-031, NFR-006). CORS is
 * OFF by default; `cors.origins` is the explicit exact-match opt-in (FR-030).
 */
import { createServer as createHttpServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';

import { createSessionAccess, localUrl, LOOPBACK_HOST } from './access.js';
import type { SessionAccess, CreateSessionAccessOptions } from './access.js';
import { findFreePort, DEFAULT_MAX_PORT_PROBES } from './port.js';
import { attachServerSocket, handshakeResponse } from './ws-frame.js';
import { childProcessSpawner } from '../console/pty.js';
import type { PtySpawner } from '../console/pty.js';
import { createRelay, isTerminalConsoleStatus } from '../console/relay.js';
import type { RelaySocket, StreamedConsoleSession } from '../console/relay.js';
import { createProject } from '../workspace/create-project.js';
import type { CreateProjectInput } from '../workspace/create-project.js';
import { readRegistry } from '../workspace/read-registry.js';
import { projectDataRepoAccess } from '../workspace/repo-state.js';
import type { RepoAccessPort } from '../workspace/repo-state.js';
import { octokitRepoAccessPort } from '../workspace/repo-state-defaults.js';
import type { ProjectDataRepo } from '../workspace/model.js';
import type { ResolvedWorkspace } from '../workspace/resolve-workspace.js';
import type { RenderedView } from '../render/render-dashboard.js';
import type { SingleProjectModel } from '../model/single-project.js';
import { projectDashboardHtml } from '../render/project-html.js';
import {
  createDashboardRenderTiers,
  renderThroughEngine,
} from '../render/render-through-engine.js';
import type {
  DashboardRenderEngine,
  DashboardRenderTiers,
} from '../render/render-through-engine.js';
import type { CacheProvider } from '../render/render-through-engine.js';
import { CLIENT_ASSET_PREFIX, readClientAsset } from './static-assets.js';
import {
  builtInRegistry,
  builtInSingleProjectRegistry,
} from '../render/built-in-pages.js';
import {
  createPageDataResolver,
  foldContributions,
  projectPageView,
} from '../render/page-registry.js';
import type {
  FoldResult,
  PageMatch,
  PageProviderBindings,
  UiSurfaceContribution,
} from '../render/page-registry.js';
import { buildNav, composeNav } from '../render/render-nav.js';
import { CATALOG } from '../render/kit/catalog.js';
import { handleApiRequest, UI_API_ROOT, apiError } from './api.js';
import type { ApiCorsConfig } from './api.js';
import {
  ALLOW_ALL_SCOPE,
  matchAllowed,
  pageAllowed,
  projectAllowed,
  scopeWorkspaceProjects,
} from './authorize.js';
import type { AuthorizationPort, ViewerScope } from './authorize.js';

/** The locally-served dashboard surface (mirrors contracts/ui-plugin-surface.ts `ServedDashboard`). */
export interface ServedDashboard {
  /** The local URL the browser opens (loopback + session token). */
  readonly url: string;
  /** The bound port. */
  readonly port: number;
  /** Open a project: spawn its console and return the streamed session (FR-008). */
  openProject(name: string): Promise<StreamedConsoleSession>;
  /** Create a project: write a projects/<name>.yml registry entry; content stays in its own repo. */
  createProject(input: CreateProjectInput): Promise<void>;
  /** Render a view's IR for an HTTP GET (the engine projects it to inert HTML). */
  view(route: string): RenderedView;
  /**
   * How the `surfaceContributions` fold went (048): pages added + pages rejected (duplicate
   * id/exact route), each with a typed reason — visible diagnostics, never a silent shadow.
   * Additive; `{ added: 0, rejected: [] }` when no contribution was supplied.
   */
  readonly surfaceDiagnostics: FoldResult;
  stop(): Promise<void>;
}

/**
 * An HTTP request resolved to a dashboard response: the projected HTML + status. `dispatch()` already
 * enforced the session token (a `401` carries the unauthorized body), so the binding only writes it.
 */
export interface DispatchResult {
  readonly status: number;
  readonly body: string;
  readonly contentType: string;
  /**
   * OPTIONAL extra response headers (additive, 048 FR-030) — today only the CORS opt-in emits any
   * (`access-control-allow-origin` for an allow-listed origin). A binding that ignores this field
   * still serves every default-configuration response correctly (no headers are emitted unless the
   * operator opted in).
   */
  readonly headers?: Readonly<Record<string, string>>;
}

/**
 * OPTIONAL request metadata a binding passes to `dispatch` (additive, 048 FR-028/FR-030): the HTTP
 * method + lower-cased headers the `AuthorizationPort` (and the CORS opt-in) inspect. A legacy/test
 * binding that omits it still works — the port then sees an empty header set.
 */
export interface DispatchMeta {
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string | undefined>>;
}

/**
 * The wiring `serve()` hands the binding so a `node:http` (or Nitro) default can drive a REAL request
 * and a REAL WebSocket upgrade. Keeping this a bundle (rather than `onRequest`/`onUpgrade` setters)
 * preserves the single `listen()` seam — a Nitro binding receives the same closure.
 */
export interface ServerWiring {
  /**
   * Resolve an HTTP GET (already including the `?t=` token) to a dashboard response. Synchronous
   * for the default configuration; MAY return a Promise when an ASYNC `authorizationPort` is
   * injected (additive — a binding awaits via `Promise.resolve(...)`, which is a no-op for the
   * plain-object result every default-configuration dispatch returns).
   */
  dispatch(url: string, meta?: DispatchMeta): DispatchResult | Promise<DispatchResult>;
  /**
   * Authorize + accept a WebSocket upgrade for `url`. Returns a {@link RelaySocket}-consuming attach
   * fn when the route + token are valid, or `null` to REFUSE the upgrade (bad route / bad token).
   */
  upgrade(url: string): ((socket: RelaySocket) => void) | null;
}

/** Injectable HTTP/WS binding (default: node:http; replaceable with a Nitro v3 binding). */
export interface ServerBinding {
  /**
   * Start listening on `host:port`; resolve once bound. The optional {@link ServerWiring} lets the
   * default binding register `request` + `upgrade` handlers; a binding that ignores it (e.g. a test
   * fake) still satisfies the interface (the argument is optional, additive).
   */
  listen(host: string, port: number, wiring?: ServerWiring): Promise<void>;
  /** Stop the server. */
  close(): Promise<void>;
  /** The base WebSocket URL for relays (e.g. `ws://127.0.0.1:<port>`). */
  socketBase(port: number): string;
}

/** Options for booting the dashboard server. */
export interface ServeOptions {
  /**
   * A resolved, validated workspace (multi-project mode). Required UNLESS {@link ServeOptions.model}
   * is supplied for single-project mode. When both are present, `model` wins (single-project).
   */
  readonly workspace?: ResolvedWorkspace;
  /**
   * A single {@link SingleProjectModel} (single-project mode, `0 ui --project <repo>`). When present,
   * the server skips the workspace registry: `/` serves the single-project view, `/console/<name>`
   * upgrades to the relay, and the project-list / create-project / settings routes are disabled.
   * Additive — absent → the existing workspace behaviour is unchanged.
   */
  readonly model?: SingleProjectModel;
  /** Preferred port (default: walk from 7017). */
  readonly port?: number;
  /** PTY spawner (default: child_process). */
  readonly spawner?: PtySpawner;
  /** The command that runs a project's agent console (feature 006). */
  readonly consoleCommand?: { command: string; args?: (projectName: string) => string[] };
  /** HTTP/WS binding (default: node:http). */
  readonly binding?: ServerBinding;
  /**
   * Dashboard access mode (NFR-008): a {@link CreateSessionAccessOptions} (or a bare token-bytes
   * number). Default `loopback-token` — bind 127.0.0.1 + a session token. `loopback-only` drops the
   * token; `lan-token` binds 0.0.0.0 (still token-gated) for LAN access.
   */
  readonly access?: number | CreateSessionAccessOptions;
  /**
   * Optional data-repo access port (R4, FR-021/FR-024). Opening a project probes its data repo and the
   * project view surfaces the `ok | unauthorized | missing` access badge. When supplied, THIS port is
   * used; absent, serve() falls back to the shippable fetch-based GitHub default
   * ({@link octokitRepoAccessPort} in `repo-state-defaults.ts` — no Octokit dep, token resolved by name
   * from `GITHUB_TOKEN`/`GH_TOKEN`), so the badge works out of the box. Best-effort — never blocks the
   * view. (`gitStatusPortFromCli` is the companion registry-state default, injected at the call site.)
   */
  readonly accessPort?: RepoAccessPort;
  /**
   * Dashboard pages contributed by OTHER plugins through the kernel's `UiSurfacePoint`
   * (048 FR-003/FR-004). Folded into the page registry AFTER the built-ins (so a contribution can
   * never shadow `/`, `/settings`, or `/projects/<name>` — FR-006); a rejected page (duplicate
   * id/exact route) is reported on {@link ServedDashboard.surfaceDiagnostics} and skipped, never a
   * boot failure. Additive — absent ⇒ built-ins only, exactly today's surface (FR-009).
   */
  readonly surfaceContributions?: readonly UiSurfaceContribution[];
  /**
   * OPTIONAL boot-resolved provider bindings feeding the `PageDataResolver` (048 FR-032): a map of
   * `ref.id → provider` (or a `(refId, plugin) → provider` scoping function) the kernel/host built
   * ONCE at boot — the request path never re-resolves. A contributed page reads its own provider
   * via `ctx.resolve(ref)`; an unbound/ungranted ref resolves `undefined` so the page renders its
   * honest empty state. Absent (the standalone server) ⇒ every ref is unbound.
   */
  readonly providerBindings?: PageProviderBindings;
  /**
   * OPTIONAL authorization port (additive, like {@link ServeOptions.accessPort} — 048 FR-028/
   * FR-031, NFR-006). Maps a request (already past the session-token gate) → a `ViewerScope` that
   * NARROWS the page list + project views on BOTH surfaces (HTML + JSON). Absent ⇒ allow-all
   * (today's behaviour, unchanged). A port returning `null`, THROWING, or REJECTING denies the
   * request with 403 (fail closed — the shipped treat-as-deny default). The scope can only ever
   * narrow — it never widens past `access.verify`.
   */
  readonly authorizationPort?: AuthorizationPort;
  /**
   * OPTIONAL API-ONLY mode (additive, Ever One parity R73/R101) for a platform that calls the JSON API
   * server-side: only `/_ever/api/` is served (every HTML page and client asset is a 404), WebSocket
   * console upgrades are refused and `openProject` is disabled (no PTY), and the session token never
   * appears in any URL the server builds (views, the returned `url`). Absent ⇒ unchanged.
   */
  readonly apiOnly?: boolean;
  /**
   * OPTIONAL CORS opt-in for the JSON API (048 FR-030). DEFAULT OFF: no `Access-Control-*` header
   * is ever emitted. A non-empty `origins` exact-match allowlist echoes the request's `Origin` on
   * API responses only. Behind this seam, revisable by Governance.
   */
  readonly cors?: ApiCorsConfig;
  /**
   * OPTIONAL resolved dashboard {@link DashboardRenderEngine} (019 FR-010/FR-017, NFR-002) — the
   * `RenderEngineRef` the kernel resolved, threaded in so the served HTML is produced AT REQUEST
   * TIME by the Agent THROUGH the engine over the runtime's two-layer cache + tiers (a real Ever Zero
   * render, cache-first + provenance). ADDITIVE + OPT-IN: ABSENT ⇒ the served bytes come from the
   * existing hand-rolled {@link projectDashboardHtml} serializer, byte-for-byte unchanged (the
   * fallback). Present ⇒ the dashboard IR streams through this engine; if the engine DECLINES a view
   * (returns a non-string) the server HONESTLY falls back to the serializer for that view, never a
   * fabricated engine claim (Principle 5). The package's own creds-free default engine
   * (`createDashboardEngine`) satisfies this — a host binds it (or a bespoke one) behind the seam.
   */
  readonly renderEngine?: DashboardRenderEngine;
  /**
   * OPTIONAL cache substrate for the render-through-engine path ({@link ServeOptions.renderEngine}).
   * Absent ⇒ the creds-free in-memory default (per-process; a re-render of the same view is still an
   * L1 hit). Ignored entirely when no `renderEngine` is supplied. A host injects a durable/shared
   * {@link CacheProvider} to persist rendered dashboard bytes across processes.
   */
  readonly renderCache?: CacheProvider;
}

/** Matches the console WS upgrade route `/console/<name>`; capture group 1 is the project name. */
const CONSOLE_ROUTE_RE = /^\/console\/([^/]+)$/;

/** Parse the `Sec-WebSocket-Key` request header from a raw upgrade request. */
function readWebSocketKey(req: IncomingMessage): string | undefined {
  const key = req.headers['sec-websocket-key'];
  return Array.isArray(key) ? key[0] : key;
}

/**
 * The default node:http binding — loopback HTTP with a real `request` listener (token-gated HTML)
 * and a real `upgrade` listener (the token-gated wterm relay over a dependency-free RFC 6455 codec).
 */
function defaultBinding(): ServerBinding {
  const server = createHttpServer();
  // Track UPGRADED (WebSocket/console) sockets so close() can destroy them. An upgraded socket is
  // detached from the http.Server's own connection tracking, so neither server.close() nor
  // closeAllConnections() ends it — without this, stop() hangs forever on an open console socket.
  const upgraded = new Set<Duplex>();
  // Register the request/upgrade wiring exactly once even if `listen` is retried (a bind-time
  // EADDRINUSE walk-forward calls `listen` again on a new port). Re-adding the handlers would
  // double-dispatch every request; the bind itself is the only part that re-runs on retry.
  let wired = false;
  return {
    listen: (host, port, wiring) =>
      new Promise<void>((resolve, reject) => {
        if (wiring && !wired) {
          wired = true;
          // HTTP GET → projected dashboard HTML or JSON (or 401 when the token check failed in
          // dispatch). `dispatch` may return a Promise (an async authorization port) — awaited via
          // Promise.resolve so the default sync path is unchanged; a rejected dispatch is a 500
          // (never a hung socket).
          server.on('request', (req: IncomingMessage, res: ServerResponse) => {
            const headers: Record<string, string | undefined> = {};
            for (const [k, v] of Object.entries(req.headers)) {
              headers[k] = Array.isArray(v) ? v[0] : v;
            }
            Promise.resolve(wiring.dispatch(req.url ?? '/', { method: req.method, headers })).then(
              (result) => {
                res.writeHead(result.status, {
                  'content-type': result.contentType,
                  ...(result.headers ?? {}),
                });
                res.end(result.body);
              },
              () => {
                res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
                res.end('Internal error');
              },
            );
          });
          // WebSocket upgrade → the relay byte-pump, after authorizing route + token.
          server.on('upgrade', (req: IncomingMessage, socket: Duplex) => {
            const attach = wiring.upgrade(req.url ?? '/');
            const wsKey = readWebSocketKey(req);
            if (!attach || !wsKey) {
              // Refuse: a bad route / bad token / missing key never reaches a PTY.
              socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
              socket.destroy();
              return;
            }
            upgraded.add(socket);
            socket.once('close', () => upgraded.delete(socket));
            socket.write(handshakeResponse(wsKey));
            attach(attachServerSocket(socket));
          });
        }
        const onError = (err: Error): void => reject(err);
        server.once('error', onError);
        server.listen(port, host, () => {
          // Bind succeeded — drop the bind-time error handler so a later runtime error does not try
          // to reject this already-settled promise.
          server.removeListener('error', onError);
          resolve();
        });
      }),
    close: () =>
      new Promise<void>((resolve) => {
        // Destroy UPGRADED console sockets explicitly — they're detached from the server's own
        // connection tracking, so server.close()/closeAllConnections() never end them — then force-close
        // the rest, so stop() is prompt and deterministic instead of hanging on an open console socket.
        for (const s of upgraded) s.destroy();
        upgraded.clear();
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
    socketBase: (port) => `ws://${LOOPBACK_HOST}:${port}`,
  };
}

/**
 * Boot the dashboard over a resolved workspace. Reads the registry once into an in-memory cache
 * (re-read on registry-mutating actions), binds loopback-only, and returns the `ServedDashboard`.
 */
/** True iff `err` is a port-already-in-use bind error (`EADDRINUSE`). */
function isAddrInUse(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { code?: unknown }).code === 'EADDRINUSE'
  );
}

export async function serve(opts: ServeOptions): Promise<ServedDashboard> {
  const access: SessionAccess = createSessionAccess(opts.access);
  // The chosen port is re-resolvable: `findFreePort` probes a free port, but the probe releases it
  // before `binding.listen` binds — under concurrent boots another process can claim it in that
  // window (a TOCTOU race). When the live bind throws EADDRINUSE we walk FORWARD and retry, which is
  // the bind-time half of the documented NFR-008 "walk-forward on conflict" (probe-time + bind-time).
  // All closures below read `port` lazily (at call time), and every closure runs strictly AFTER the
  // bind loop settles, so re-resolving the binding before they execute is safe.
  // Hosted (API-only, R73/R101) with a given port: bind EXACTLY that port — the platform routes to it,
  // so a busy port must fail loud (EADDRINUSE), never shift to a neighbour nobody calls.
  let port = opts.apiOnly === true && opts.port !== undefined ? opts.port : await findFreePort(opts.port);
  const binding = opts.binding ?? defaultBinding();
  const spawner = opts.spawner ?? childProcessSpawner;

  // 019 FR-010/FR-017: when a `RenderEngineRef` is resolved for the dashboard, build the ONE shared
  // two-layer cache the request-time render path reuses across every request (a fresh per-request
  // cache would never hit). Absent an engine, this is unused and the hand-rolled serializer serves
  // every response (the byte-unchanged fallback). Built once here so a re-render of the same view is
  // an L1 hit (cache-first, Principle 4) — the dashboard on the same cache substrate a route uses.
  const renderTiers: DashboardRenderTiers | undefined = opts.renderEngine
    ? createDashboardRenderTiers(opts.renderCache)
    : undefined;

  // Single-project mode (0 ui --project): serve ONE data repo with no workspace registry. When
  // `opts.model` is present the registry is never read; `/` is the single-project view and only the
  // model's own project may open a console.
  const single: SingleProjectModel | undefined = opts.model;
  if (!single && !opts.workspace) {
    throw new Error('serve() requires either a workspace (multi-project) or a model (single-project).');
  }

  // In-memory cache of the registry; refreshed after a registry-mutating action (cache, not truth).
  // Unused in single-project mode (the registry is never read).
  let workspaceModel = single ? undefined : readRegistry(opts.workspace!);
  const sessions = new Map<string, StreamedConsoleSession>();
  // A best-effort cache of each project's data-repo access state (R4); populated lazily on a project
  // view when an access port is supplied. Never blocks the view — absence renders the default badge.
  const accessCache = new Map<string, ProjectDataRepo>();
  // The EFFECTIVE data-repo access port (FR-021/FR-024): the host-injected `opts.accessPort` wins;
  // absent, it falls back to the shippable fetch-based GitHub default (`octokitRepoAccessPort`, no
  // Octokit dep) so opening a project surfaces the ok|unauthorized|missing badge out of the box.
  // Additive — a host that wires isomorphic-git / a real Octokit still overrides it.
  const accessPort: RepoAccessPort = opts.accessPort ?? octokitRepoAccessPort();

  /** Build the wterm relay socket URL for a project (token-gated), reused by view + openProject. */
  const consoleSocketUrl = (name: string, withToken: boolean): string => {
    const base = `${binding.socketBase(port)}/console/${encodeURIComponent(name)}`;
    // API-only (hosted): the token never rides a URL the server builds (R73).
    return withToken && access.token !== null && opts.apiOnly !== true ? `${base}?t=${access.token}` : base;
  };

  // ---- The DashboardPage registry (048 FR-001/FR-002): built-ins register FIRST, then any ----
  // ---- UiSurfacePoint contributions fold in AFTER them (FR-004/FR-006).                    ----

  /** The console socket URL a view embeds: a live session's tokenised URL, or the bare relay URL. */
  const viewSocketUrl = (name: string): string =>
    sessions.get(name)?.socketUrl ?? consoleSocketUrl(name, false);

  // The REQUEST-scoped viewer scope (048 FR-028). `dispatch` resolves the authorization port's
  // scope, installs it here for the synchronous render, and restores allow-all in a `finally` —
  // so the public `dash.view(route)` (and every default-configuration request) renders EXACTLY
  // today's allow-all surface (`scopeWorkspaceProjects` is identity under allow-all — NFR-002).
  let currentScope: ViewerScope = ALLOW_ALL_SCOPE;

  const registry = single
    ? builtInSingleProjectRegistry({ getModel: () => single, socketUrlFor: viewSocketUrl })
    : builtInRegistry({
        // Late-bound: reads the CURRENT cache so createProject's refresh is reflected (FR-002),
        // narrowed to the ACTIVE viewer scope (identity under the allow-all default — FR-028).
        getWorkspace: () => scopeWorkspaceProjects(workspaceModel!, currentScope),
        socketUrlFor: viewSocketUrl,
        // Surface a probed data-repo access state when one has been computed (R4); else the view's
        // default ('ok') badge. The probe itself is kicked off out-of-band (see refreshAccess).
        dataRepoFor: (name) => accessCache.get(name),
      });
  const surfaceDiagnostics: FoldResult = foldContributions(
    registry,
    opts.surfaceContributions ?? [],
  );
  // The FR-032 PageDataResolver over the OPTIONAL boot-resolved bindings (unbound ⇒ undefined ⇒
  // the page's honest empty state; the standalone server typically has no bindings).
  const pageDataResolver = createPageDataResolver(opts.providerBindings);

  const view = (route: string): RenderedView => {
    const path = route === '' ? '/' : route;
    // First-match registry lookup (FR-001). An unknown route preserves the historical HTML
    // fall-through to the project list (the JSON API's stricter 404 lives on the API branch).
    const matched: PageMatch | null = registry.match(path) ?? registry.match('/');
    /* v8 ignore next — both registries carry a page matching '/' (built-ins register first). */
    if (!matched) throw new Error('page registry has no page for the fallback route "/"');
    const resolvedRoute = registry.match(path) ? path : '/';
    // Run the PageDataResolver, then the page's projector, isolated (one bad page ⇒ an honest
    // degraded view, never a broken dashboard) — FR-032 + the Edge-Case isolation rule.
    const body = projectPageView(
      matched,
      {
        route: resolvedRoute,
        ...(matched.param !== undefined ? { param: matched.param } : {}),
        // ctx.data = the whole resolved workspace (the shipped FR-032/clarification default),
        // narrowed to the ACTIVE viewer scope so a CONTRIBUTED page can never read a project an
        // injected AuthorizationPort denied (identity under the allow-all default — the FR-028
        // narrow-only posture; built-ins read the same scoped model via deps.getWorkspace()).
        data: single ?? scopeWorkspaceProjects(workspaceModel!, currentScope),
        socketUrl: viewSocketUrl,
      },
      pageDataResolver,
    );
    // FR-033: COMPOSE the registry-derived nav as the chrome region (index 0) of every served
    // view — the page BODY nodes are untouched (FR-002 byte-equivalence holds for the body). An
    // empty nav (single-project mode / no nav metadata) composes nothing. The nav derives from
    // the pages VISIBLE to the active viewer scope (allow-all default = every page — FR-028).
    const nav = buildNav(registry.pages().filter((p) => pageAllowed(currentScope, p.id)), {
      route: resolvedRoute,
      pageId: matched.page.id,
      ...(matched.param !== undefined ? { param: matched.param } : {}),
    });
    return composeNav(body, nav);
  };

  /** Spawn (or reuse a live) console session for a project — shared by openProject + the WS upgrade. */
  const openProjectSession = (name: string): StreamedConsoleSession => {
    const existing = sessions.get(name);
    // Reuse a session whose PTY is still running; only respawn once it has terminated.
    if (existing && !isTerminalConsoleStatus(existing.status())) {
      return existing;
    }
    const cmd = opts.consoleCommand ?? { command: '0', args: (p: string) => ['console', p] };
    const pty = spawner.spawn({
      projectName: name,
      command: cmd.command,
      args: cmd.args?.(name) ?? ['console', name],
      // Single-project mode has no workspace root; run the console in the current working directory.
      cwd: opts.workspace?.root ?? process.cwd(),
    });
    const session = createRelay(pty, consoleSocketUrl(name, true));
    sessions.set(name, session);
    return session;
  };

  /**
   * Probe a project's data-repo access state via the optional {@link ServeOptions.accessPort} and
   * cache it for the project view (R4). Best-effort + non-blocking: any failure leaves the default
   * badge in place. Returns the computed repo (or undefined when no port / no such project).
   */
  const refreshAccess = async (name: string): Promise<ProjectDataRepo | undefined> => {
    if (!workspaceModel) return undefined;
    const entry = workspaceModel.projects.find((p) => p.name === name);
    if (!entry) return undefined;
    // The effective port is the host-injected one or the shippable GitHub default (FR-024) — either
    // way this is best-effort and never blocks the view (projectDataRepoAccess swallows failures).
    const dataRepo = await projectDataRepoAccess(entry.dataRepo, accessPort);
    accessCache.set(name, dataRepo);
    return dataRepo;
  };

  // ---- The HTTP/WS wiring handed to the binding (token enforcement lives here) ----

  /** Extract `{ pathname, token }` from a request URL, resolved against the loopback origin. */
  const parseRequest = (rawUrl: string): { pathname: string; token: string | undefined } => {
    const u = new URL(rawUrl, `http://${LOOPBACK_HOST}:${port}`);
    return { pathname: u.pathname, token: u.searchParams.get('t') ?? undefined };
  };

  /** The 401 body for a request that fails the session-token check. */
  const unauthorized = (): DispatchResult => ({
    status: 401,
    contentType: 'text/html; charset=utf-8',
    body:
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>401</title></head>' +
      '<body><main><h1>401</h1><p>Missing or invalid session token. Open the dashboard from the ' +
      'URL printed by <code>0 ui</code>.</p></main></body></html>',
  });

  /** A `?t=<token>` query suffix when the session is token-gated; empty otherwise. */
  const tokenQuery = (): string => (access.token !== null ? `?t=${access.token}` : '');

  /** The hydration asset URLs (token-gated) handed to the HTML so the browser can fetch + hydrate. */
  const hydrationAssets = (): { clientJsUrl: string; clientCssUrl: string } => ({
    clientJsUrl: `${CLIENT_ASSET_PREFIX}client.js${tokenQuery()}`,
    clientCssUrl: `${CLIENT_ASSET_PREFIX}client.css${tokenQuery()}`,
  });

  /** 404 for an asset path that does not resolve (e.g. the package was not built). */
  const notFound = (): DispatchResult => ({
    status: 404,
    contentType: 'text/plain; charset=utf-8',
    body: 'Not found',
  });

  /** The 403 body for a request an `AuthorizationPort` denied (fail closed — FR-031/NFR-006). */
  const forbiddenHtml = (): DispatchResult => ({
    status: 403,
    contentType: 'text/html; charset=utf-8',
    body:
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>403</title></head>' +
      '<body><main><h1>403</h1><p>This request is outside the authorized scope.</p></main>' +
      '</body></html>',
  });

  /** The typed 403 for a denied request, shaped per surface (JSON envelope on the API namespace). */
  const forbidden = (pathname: string): DispatchResult =>
    pathname.startsWith(UI_API_ROOT)
      ? apiError(403, CATALOG.version, 'forbidden', 'this request is outside the authorized scope')
      : forbiddenHtml();

  /**
   * Apply the CORS OPT-IN (FR-030, invariant I10) to an API response: by DEFAULT nothing is added
   * (no `Access-Control-*` header, ever); with a non-empty exact-match `cors.origins` allowlist
   * the request's `Origin` is echoed when (and only when) it is listed.
   */
  const withCors = (result: DispatchResult, meta?: DispatchMeta): DispatchResult => {
    const origins = opts.cors?.origins;
    if (!origins || origins.length === 0) return result;
    const origin = meta?.headers?.['origin'];
    if (origin === undefined || !origins.includes(origin)) return result;
    return {
      ...result,
      headers: { ...(result.headers ?? {}), 'access-control-allow-origin': origin, vary: 'origin' },
    };
  };

  /**
   * Resolve an already-authenticated, already-authorized request under `scope`. Installs the scope
   * for the synchronous render (restored in `finally` so `dash.view()` and the next request start
   * allow-all), then branches: the JSON API namespace (BEFORE the client-asset/HTML branches —
   * `/_ever/api/` nests inside the `/_ever/` asset prefix), client assets, then the HTML fallback.
   */
  const finishDispatch = (pathname: string, rawUrl: string, scope: ViewerScope, meta?: DispatchMeta): DispatchResult | Promise<DispatchResult> => {
    // API-only (hosted, R73): nothing but the JSON API — no HTML page, no client asset (their links
    // would carry the token to a browser).
    if (opts.apiOnly === true && !pathname.startsWith(UI_API_ROOT)) return notFound();
    // Single-project mode serves ONE project through a catch-all page that carries no project
    // parameter — so the project axis is checked HERE (a scope that excludes it denies, FR-028).
    if (single && !projectAllowed(scope, single.name)) return forbidden(pathname);
    currentScope = scope;
    try {
      // JSON API branch (048 FR-017..FR-026) — AFTER access.verify, BEFORE the HTML fallback (I1/I5).
      if (pathname.startsWith(UI_API_ROOT)) {
        const url = new URL(rawUrl, `http://${LOOPBACK_HOST}:${port}`);
        const api = handleApiRequest(pathname, url.searchParams, {
          registry,
          view,
          kitVersion: CATALOG.version,
          scope,
        });
        return withCors(api, meta);
      }
      // Client bundle assets (Phase 4.5) — token-gated like every other route, served from dist/client.
      if (pathname.startsWith(CLIENT_ASSET_PREFIX)) {
        const asset = readClientAsset(pathname);
        if (!asset) return notFound();
        return { status: 200, contentType: asset.contentType, body: asset.body };
      }
      // HTML fallback. A scoped viewer may not open a page/project outside its scope (FR-028);
      // an unknown route keeps the historical fall-through to the project list inside view().
      const matched = registry.match(pathname === '' ? '/' : pathname);
      if (matched && !matchAllowed(matched, scope)) return forbiddenHtml();
      // Compute the dashboard IR SYNCHRONOUSLY under the installed viewer scope (view() reads
      // `currentScope`); the async engine render below runs AFTER the scope is restored, over the
      // already-scoped IR — so scoping is unaffected by the render path (019 FR-010).
      const renderedView = view(pathname);
      const assets = hydrationAssets();
      // 019 FR-010/FR-017: when a `RenderEngineRef` is resolved, serve the IR THROUGH it over the
      // two-layer cache (a real request-time Ever Zero render, cache-first + provenance). The engine
      // reuses the SAME hydration assets, so a rendered-through response carries the client bundle
      // exactly like the fallback. If the engine declines (returns null → non-string body), fall
      // back to the hand-rolled serializer for THIS view — honestly, never a fabricated claim.
      if (renderTiers && opts.renderEngine) {
        return renderThroughEngine(renderTiers, opts.renderEngine, renderedView, assets).then(
          (result) =>
            result !== null
              ? { status: 200, contentType: 'text/html; charset=utf-8', body: result.html }
              : {
                  status: 200,
                  contentType: 'text/html; charset=utf-8',
                  body: projectDashboardHtml(renderedView, assets),
                },
        );
      }
      return {
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: projectDashboardHtml(renderedView, assets),
      };
    } finally {
      currentScope = ALLOW_ALL_SCOPE;
    }
  };

  const wiring: ServerWiring = {
    dispatch(rawUrl, meta) {
      const { pathname, token } = parseRequest(rawUrl);
      // Enforce the session token on the live request (FR-023/NFR-008/NFR-010). `loopback-only`
      // disables gating (access.verify always true), preserving that deliberate opt-out. The JSON
      // API 401s EXACTLY like the HTML surface (FR-023 — the same gate, the same response).
      if (!access.verify(token)) return unauthorized();
      // The authorization port (FR-028/FR-031): absent ⇒ allow-all, synchronously (today's path,
      // byte-for-byte). Present ⇒ resolve its scope; `null`/throw/reject ⇒ 403 deny (fail closed).
      const port = opts.authorizationPort;
      if (!port) return finishDispatch(pathname, rawUrl, ALLOW_ALL_SCOPE, meta);
      let decision: ViewerScope | null | Promise<ViewerScope | null>;
      try {
        decision = port.authorize({
          url: rawUrl,
          ...(meta?.method !== undefined ? { method: meta.method } : {}),
          headers: meta?.headers ?? {},
        });
      } catch {
        return forbidden(pathname); // a THROWING port denies — never allows (FR-031)
      }
      if (decision !== null && typeof (decision as PromiseLike<unknown>)?.then === 'function') {
        return Promise.resolve(decision as Promise<ViewerScope | null>).then(
          (scope) => (scope === null ? forbidden(pathname) : finishDispatch(pathname, rawUrl, scope, meta)),
          () => forbidden(pathname), // a REJECTING port denies (fail closed)
        );
      }
      const scope = decision as ViewerScope | null;
      return scope === null ? forbidden(pathname) : finishDispatch(pathname, rawUrl, scope, meta);
    },
    upgrade(rawUrl) {
      // API-only (hosted, R73/R101): no console sockets at all — a PTY is never reachable remotely.
      if (opts.apiOnly === true) return null;
      const { pathname, token } = parseRequest(rawUrl);
      if (!access.verify(token)) return null; // refuse a bad/missing token on the socket too
      const m = CONSOLE_ROUTE_RE.exec(pathname);
      if (!m) return null; // only `/console/<name>` upgrades
      let name: string;
      try {
        name = decodeURIComponent(m[1]!);
      } catch {
        name = m[1]!;
      }
      // Only a known project may open a console: in single-project mode, just the model's project;
      // in workspace mode, a project that exists in the registry.
      const known = single
        ? name === single.name
        : workspaceModel!.projects.some((p) => p.name === name);
      if (!known) return null;
      return (socket: RelaySocket) => {
        const session = openProjectSession(name);
        session.attach(socket);
      };
    },
  };

  // Bind, walking FORWARD on a bind-time EADDRINUSE (the port was probed free but claimed before the
  // live bind — a TOCTOU race under concurrent boots). Bounded by the same probe budget as the
  // probe-time walk (NFR-008). An explicit `opts.port` is honoured once and not walked — an operator
  // who pins a port wants that exact port, so its conflict surfaces rather than silently shifting.
  if (opts.port !== undefined) {
    await binding.listen(access.host, port, wiring);
  } else {
    let bound = false;
    let lastErr: unknown;
    for (let attempt = 0; attempt < DEFAULT_MAX_PORT_PROBES && !bound; attempt++) {
      try {
        await binding.listen(access.host, port, wiring);
        bound = true;
      } catch (err) {
        if (!isAddrInUse(err)) throw err;
        lastErr = err;
        port = await findFreePort(port + 1);
      }
    }
    if (!bound) throw lastErr;
  }

  return {
    // API-only (hosted): the returned URL carries no token (a caller serialising it must not leak it).
    url: opts.apiOnly === true ? new URL('/', `http://${LOOPBACK_HOST}:${port}`).toString() : localUrl(port, access, '/'),
    port,

    async openProject(name) {
      if (opts.apiOnly === true) throw new Error('console sessions are disabled in API-only (hosted) mode');
      // Kick off a best-effort access probe alongside opening the console (R4); never blocks.
      void refreshAccess(name);
      return openProjectSession(name);
    },

    async createProject(input) {
      // Single-project mode has no workspace registry to write to — creating projects is disabled.
      if (single || !opts.workspace) {
        throw new Error('createProject is unavailable in single-project mode (0 ui --project).');
      }
      createProject(opts.workspace, input);
      // Refresh the cache so subsequent views reflect the new registry entry.
      workspaceModel = readRegistry(opts.workspace);
    },

    view,

    surfaceDiagnostics,

    async stop() {
      for (const session of sessions.values()) session.stop();
      sessions.clear();
      await binding.close();
    },
  };
}
