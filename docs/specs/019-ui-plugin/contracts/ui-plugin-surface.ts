/**
 * Contract: @ever-zero/plugin-ui plugin contribution surface
 * Feature: 019-ui-plugin (@ever-zero/plugin-ui dashboard plugin)
 *
 * The dashboard is an OPTIONAL, runtime-installable plugin (packages/plugins/ui, installed via
 * `0 add ui`) — NOT a built-in (§67, §72.8). It contributes new CLI commands + console tools
 * (CLI contributions, §40) plus a browser PTY relay (wterm), and it DEPENDS on the
 * EverAuthAdapter behind AuthProviderRef. It does NOT modify the core; removing it leaves the
 * core unchanged (FR-001/FR-015/FR-016).
 *
 * Grounding: design doc §67, §72.8, §73 (the @ever-zero/plugin SDK), CLI table
 * ("0 ui — Open the optional dashboard plugin in a browser, Git-backed by the workspace repo").
 * Constitution Principle 9 (runtime install, least-privilege needs). Spec FR-001/002/003/008/
 * 015/016, NFR-003/NFR-007/NFR-008.
 *
 * Types below are illustrative of the contribution shape; the concrete `definePlugin`, command
 * point, and ProviderRef machinery live in @ever-zero/plugin / @ever-zero/kernel (feature 001).
 *
 * AS-SHIPPED ALIGNMENT (spec↔code) — these notes document how `packages/plugins/ui` realizes this
 * illustrative surface; no clause below is removed:
 *   • `UiPluginManifest` here is the rich contribution-shape. The shipped `package.json` "ever" block
 *     uses the kernel's ACTUAL `EverManifest` shape (string token ids): `provides: []`,
 *     `contributes: ["ever.command"]`, `needs: { fs:["ever-workspace"], net:["github.com"],
 *     secrets:["GITHUB_TOKEN"] }`. The `dependsOn: ['AuthProviderRef']` is expressed at runtime via
 *     the `AuthProviderRef` token (the plugin `provides` nothing); the `relay: 'wterm-pty'` + console
 *     tools (`open-project`, `create-project`) are exposed in `src/manifest.ts` (UI_CONSOLE_TOOLS);
 *     the `process:['pty']` need maps to the spawned-process scope. (FR-025; this contract is not yet
 *     mirrored in-package — task T042.)
 *   • `ServedDashboard` (shipped, `src/server/serve.ts`) ADDS `port: number` and `view(route)` and
 *     binds loopback-only with a per-session token on `url` (FR-023, NFR-010); `openProject` returns
 *     the richer `StreamedConsoleSession` (with `status()` as a method + `attach`/`onStatus`/`stop`).
 *   • `StreamedConsole.status` (shipped `ConsoleStatus`) is the same union; the relay makes terminal
 *     states sticky and `disconnected`-on-drop authoritative (FR-008 Edge Cases, NFR-011).
 *   • External capabilities are reached through injectable provider ports with dependency-free
 *     defaults (PtySpawner / ServerBinding / GitStatusPort / RepoAccessPort / wterm client) — FR-024.
 */
import type { EverAuthAdapter } from './ever-auth-adapter';

/** `0 ui [path]` — open the dashboard in a browser over a local ever-workspace repo (§67). */
export interface UiCommandContribution {
  readonly verb: 'ui';
  /**
   * Resolve the workspace path: implicit cwd (`0 ui`, `0 ui .`) or explicit (`0 ui ./workspace`).
   * Validates an ever-workspace repo (ever.yml + registry) is present before serving.
   * [NEEDS CLARIFICATION — FR-002: behavior when the path is NOT a valid ever-workspace
   *  (clear error / offer to initialize / refuse).]
   */
  run(args: { path?: string }): Promise<ServedDashboard>;
}

/** The locally-served dashboard surface. Served from the LOCAL process; browser is only the screen. */
export interface ServedDashboard {
  /**
   * The local URL the browser opens (the doc shows http://localhost:7017 as an EXAMPLE).
   * [NEEDS CLARIFICATION — NFR-008: default port, port-conflict + concurrent-instance handling,
   *  and whether the server binds to localhost only / is token-gated.]
   */
  readonly url: string;
  /** Open a project: stream its live Ever Zero console into the browser (FR-008). */
  openProject(name: string): Promise<StreamedConsole>;
  /** Create a project: write a projects/<name>.yml registry entry; content stays in its own repo (FR-007). */
  createProject(input: CreateProjectInput): Promise<void>;
  stop(): Promise<void>;
}

export interface CreateProjectInput {
  readonly name: string;
  /** Pointer to the project's OWN data repo (project ↔ repo) — never its content. */
  readonly dataRepo: { host?: string; owner: string; repo: string };
}

/**
 * A streamed project console: the Ink agent loop (§39) runs as a process; Ever Zero relays its PTY
 * to a WebSocket and the browser renders it with wterm (Vercel Labs WASM/DOM web terminal) —
 * real selection / copy / find. The browser does NOT run the model (FR-003).
 */
export interface StreamedConsole {
  readonly projectName: string;
  readonly socketUrl: string; // the wterm byte-stream endpoint (the PTY relay)
  /** Must reflect interrupted state, not appear frozen, on exit/crash/disconnect (Edge Cases). */
  readonly status: 'starting' | 'live' | 'exited' | 'crashed' | 'disconnected';
}

/**
 * The plugin manifest the kernel reads (least-privilege `needs`, declared tokens). Read WITHOUT
 * executing the plugin (§73.2). Secrets (the GitHub token) are referenced by name and resolved
 * through the auth/secrets provider — never stored in ever.yml (Principle 9, NFR-005).
 */
export interface UiPluginManifest {
  readonly name: '@ever-zero/plugin-ui';
  /** CLI contributions: the `0 ui` verb + console tools (§40, §72.8). */
  readonly contributes: { commands: ['ui']; consoleTools: string[]; relay: 'wterm-pty' };
  /** This plugin provides no provider token; it DEPENDS on AuthProviderRef (EverAuthAdapter). */
  readonly dependsOn: ['AuthProviderRef'];
  /** Least-privilege resources the kernel grants (Principle 9, NFR-003). */
  readonly needs: {
    filesystem: ['ever-workspace']; // read the workspace repo (+ write registry entries)
    network: ['github.com']; // Octokit ops with the adapter-supplied token
    process: ['pty']; // spawn the Ink agent loop + relay its PTY
  };
}

/** The runtime context the plugin receives — the resolved auth adapter, never a vendor. */
export interface UiPluginContext {
  readonly auth: EverAuthAdapter; // resolved behind AuthProviderRef (one per deployment)
}
