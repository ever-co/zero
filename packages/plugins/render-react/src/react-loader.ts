/**
 * Lazy, install-safe loader for the OPTIONAL `react` / `react-dom/server` peer dependencies.
 *
 * Feature 004-render-ir + 018-output-modes (FR-009, FR-014). `react` and `react-dom` are OPTIONAL
 * peer dependencies of this package (mirror @ever-zero/plugin-ui's peerDependenciesMeta), so the package
 * MUST install and load with them ABSENT — the default `0` boot stays inert-HTML/Solid and never
 * pulls React in (Constitution P8 "OSS-only default"; the owner's OSS-default rule). React is loaded
 * ONLY when this renderer is actually invoked, via a dynamic `import()`; if the peers are missing the
 * loader throws ONE clear, typed {@link ReactRendererError} (NFR — honest failure, not a cryptic
 * module-not-found). No top-level `import "react"` exists anywhere in this package, so merely loading
 * the module (e.g. registering the plugin, reading its maturity) never touches React.
 */

/** The minimal React surface this renderer uses: `createElement` (the framework-agnostic factory). */
export interface ReactLike {
  createElement(
    type: unknown,
    props?: Record<string, unknown> | null,
    ...children: unknown[]
  ): unknown;
}

/** The minimal `react-dom/server` surface: deterministic SSR-to-string with NO hydration markers. */
export interface ReactDomServerLike {
  /** Render a React element to a static, indexable HTML string (no `data-reactroot`, NFR-001). */
  renderToStaticMarkup(element: unknown): string;
}

/** Both halves of the loaded React runtime. */
export interface LoadedReact {
  readonly react: ReactLike;
  readonly server: ReactDomServerLike;
}

/**
 * The typed error thrown when {@link loadReact} is invoked but the optional `react` / `react-dom`
 * peers are not installed. A clear, actionable message (install the peers, or use the default inert
 * renderer) rather than a raw `ERR_MODULE_NOT_FOUND` (the "lower throws a clear typed error only if
 * invoked without react present" contract).
 */
export class ReactRendererError extends Error {
  override readonly name = "ReactRendererError";
  /** The underlying cause (the module-resolution failure), preserved for diagnostics. */
  override readonly cause?: unknown;
  constructor(message: string, cause?: unknown) {
    super(message);
    if (cause !== undefined) this.cause = cause;
  }
}

/** The actionable hint appended to every {@link ReactRendererError} (single source of truth). */
const INSTALL_HINT =
  'The "react" output sub-mode (app:rsc) requires the optional peer dependencies "react" and ' +
  '"react-dom". Install them (e.g. `0 add react react-dom` / `pnpm add react react-dom`) to ship ' +
  "this target, or keep the default inert-HTML/Solid renderer (no React needed).";

/**
 * Dynamically load `react` + `react-dom/server`, install-safe. Returns the loaded runtime, or throws
 * a single {@link ReactRendererError} (with the original module-resolution error as its `cause`) when
 * either peer is absent. Awaiting this is the ONLY place React is ever resolved; a caller that never
 * lowers (only registers the plugin / reads maturity) never reaches it.
 */
export async function loadReact(): Promise<LoadedReact> {
  let react: ReactLike;
  let server: ReactDomServerLike;
  try {
    // Dynamic specifier so the bundler/loader does not eagerly resolve the optional peer at module
    // load (verbatimModuleSyntax-safe; no static `import "react"` anywhere in this package).
    const reactMod = (await import("react")) as { default?: ReactLike } & ReactLike;
    react = (reactMod.default ?? reactMod) as ReactLike;
  } catch (cause) {
    throw new ReactRendererError(`Cannot load "react". ${INSTALL_HINT}`, cause);
  }
  try {
    const serverMod = (await import("react-dom/server")) as {
      default?: ReactDomServerLike;
    } & ReactDomServerLike;
    server = (serverMod.default ?? serverMod) as ReactDomServerLike;
  } catch (cause) {
    throw new ReactRendererError(`Cannot load "react-dom/server". ${INSTALL_HINT}`, cause);
  }
  if (typeof react.createElement !== "function") {
    throw new ReactRendererError(`Loaded "react" has no createElement. ${INSTALL_HINT}`);
  }
  if (typeof server.renderToStaticMarkup !== "function") {
    throw new ReactRendererError(
      `Loaded "react-dom/server" has no renderToStaticMarkup. ${INSTALL_HINT}`,
    );
  }
  return { react, server };
}
