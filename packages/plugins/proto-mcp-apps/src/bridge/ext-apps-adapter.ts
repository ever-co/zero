/**
 * @ever-zero/proto-mcp-apps — a thin adapter over `@modelcontextprotocol/ext-apps` (FR-013, SEP-1865).
 *
 * The live `ui/*` JSON-RPC-over-postMessage bridge is built on the OFFICIAL SEP-1865 extension
 * library (`new App()` / `await app.connect()`) — NOT the legacy `window.openai` compatibility layer
 * (FR-013). The bridge is the ONLY live channel after the host frames the inert bundle:
 *
 *   ui/initialize → McpUiInitializeResult → ui/notifications/initialized → host pushes tool-input →
 *   tool-result
 *
 * This adapter keeps the dependency at arm's length: the `ext-apps` request/response surface has
 * churned across pre-GA revisions, so — exactly as `@ever-zero/proto-mcp` does for the MCP SDK transport
 * — we declare the minimal shape we use and load the real module LAZILY at connect time. This lets
 * the package compile and the deterministic static bundle (the cached artifact) be produced WITHOUT
 * the live library present; the library is needed only to drive the per-session bridge at runtime.
 *
 * TODO(M-ext-apps): once the `@modelcontextprotocol/ext-apps` API surface is pinned against the
 *   deployed version, replace the lazy `import()` + minimal local interface with a direct
 *   `import { App } from '@modelcontextprotocol/ext-apps'` and the library's own types. No call-site
 *   change beyond the import — `connectAppBridge()` already returns the canonical `App` handle.
 *
 * Spec: FR-013, NFR-007, acceptance #8. Design: §36, Appendix item 7.
 */

/** The minimal `App` surface this plugin drives (SEP-1865 `ext-apps`). Kept local until pinned. */
export interface ExtApp {
  /** Open the `ui/*` bridge (ui/initialize handshake). Resolves once the host is connected. */
  connect(): Promise<void>;
  /** Register a handler for host-pushed tool input (`ontoolinput`-style callback). */
  onToolInput?(handler: (input: unknown) => void): void;
  /** Auto-resize the framed app to its content (SEP-1865 addition over window.openai). */
  autoResize?(): void;
}

/** Options for booting the bridge — kept minimal + host-agnostic (NFR-007). */
export interface AppBridgeOptions {
  /** Handler invoked when the host pushes tool input over the bridge. */
  onToolInput?: (input: unknown) => void;
  /** Enable auto-resize if the host supports it. */
  autoResize?: boolean;
}

/**
 * Lazily load `@modelcontextprotocol/ext-apps` and construct an `App`. The dynamic import is the
 * load-bearing decoupling: the static bundle does not need the library to be RESOLVED at projection
 * time; only the live, per-session bridge does.
 */
async function loadExtApps(): Promise<{ App: new () => ExtApp }> {
  // The module specifier is the real npm package (declared in package.json#dependencies). It is
  // imported lazily so projection (the cached static path) never requires it to be present.
  const mod = (await import('@modelcontextprotocol/ext-apps')) as unknown as {
    App: new () => ExtApp;
  };
  return mod;
}

/**
 * Connect the live `ui/*` bridge for a framed app. This is the ONLY live channel (FR-013); the
 * legacy `window.openai` layer is not used as the primary surface. Returns the connected `App`.
 *
 * Runs only at runtime inside a host-framed app — never at projection time (the static bundle is
 * produced without it). The handshake/session ids it carries are explicitly NOT part of the cached
 * bundle (NFR-002).
 */
export async function connectAppBridge(options: AppBridgeOptions = {}): Promise<ExtApp> {
  const { App } = await loadExtApps();
  const app = new App();

  if (options.onToolInput && typeof app.onToolInput === 'function') {
    app.onToolInput(options.onToolInput);
  }

  await app.connect(); // ui/initialize → McpUiInitializeResult → ui/notifications/initialized

  if (options.autoResize && typeof app.autoResize === 'function') {
    app.autoResize();
  }

  return app;
}

/** True iff the bridge surface is the SEP-1865 `ext-apps` one (not the legacy `window.openai`). */
export const BRIDGE_SURFACE = 'ext-apps' as const;
