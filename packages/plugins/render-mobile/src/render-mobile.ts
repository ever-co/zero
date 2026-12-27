/**
 * `@ever-zero/render-mobile` — the OPT-IN mobile renderer for Ever Zero's `output: mobile` (pragmatic-first).
 *
 * Feature 018-output-modes (FR-006, FR-009, FR-013, FR-014; §61 "Output modes: from page to web app
 * to mobile", Table 32). The pragmatic FIRST mobile path: the mobile page content IS the inert web
 * build (FR-006) — so this renderer DELEGATES the HTML lowering to kit-html's `site` web lowering
 * (`createSiteRendererPlugin().lower`, which runs the SAME `renderHtml` inert stack) rather than
 * re-implementing it, then ATTACHES a {@link NativeShellArtifact} `{ platform, webBuildRef }`
 * describing the Capacitor wrap of that web build. It fills kit-html's existing {@link RendererPlugin}
 * contract for `mode: 'mobile'` — so it plugs into the output-mode lowering seam with NO core/kernel
 * change (kit-html resolves it from the renderer registry once injected; see ./plugin.ts).
 *
 * Determinism (NFR-001): the HTML is byte-identical to the kit-html web lowering of the same plan
 * (it's the SAME call), and `webBuildRef` is a fixed, content-stable handle derived from the plan's
 * catalog coordinates + route, so two lowerings of a fixed input are byte-identical.
 *
 * HONEST maturity (FR-013, §61 "Honest status"): mobile-via-Capacitor-wrap is the PRAGMATIC FIRST
 * mobile path — so the renderer reports `maturity: "pragmatic-first"` (the truthful value `0 targets`
 * surfaces), not `first-class` (which would overclaim a native renderer). First-class native ships
 * behind the SAME renderer interface as it hardens (FR-014).
 *
 * SCOPE: this renderer + its scaffold emitter (./shell) STOP at the inert web build + the
 * `NativeShellArtifact` descriptor + the Capacitor scaffold FILES. They never run the Capacitor CLI,
 * never compile a native binary, and pull NO native toolchain (out of CI scope; a device/SDK is
 * required). OSS-only default preserved (Constitution P8): the default `0` boot never loads this
 * renderer; mobile is opt-in (named in `ever.yml` / `0 add render-mobile`).
 *
 * See Ever_Framework_Design.pdf §61/§72.4; docs/specs/018-output-modes.
 */

import { createHash } from "node:crypto";

import {
  createSiteRendererPlugin,
  type HydrationLevel,
  type LowerInput,
  type LowerResult,
  type MaturityStatus,
  type NativeShellArtifact,
  type RenderHtmlOptions,
  type RendererPlugin,
  type UIPlan,
} from "@ever-zero/kit-html";
import {
  emitCapacitorScaffold,
  type CapacitorScaffoldOptions,
  type ScaffoldFile,
} from "./shell/capacitor-scaffold.js";

export {
  capacitorConfig,
  emitCapacitorScaffold,
  scaffoldReadme,
  wwwIndexHtml,
  type CapacitorScaffoldOptions,
  type ScaffoldFile,
} from "./shell/capacitor-scaffold.js";

/** The output mode this renderer serves (the `mobile` mode). */
const RENDER_MODE = "mobile" as const;
/**
 * The hydration level this target produces. The Capacitor wrap inherits the kit-html web base's level
 * — which is INERT — so `mobile` is `none` (kit-html `hydrationFor('mobile') === 'none'`); we report
 * the same so the maturity read-out + the route resolution agree (FR-015).
 */
const RENDER_HYDRATION: HydrationLevel = "none";
/**
 * HONEST maturity (FR-013): mobile-via-Capacitor-wrap is the PRAGMATIC FIRST mobile path — the
 * truthful value `0 targets` surfaces, not `first-class` (which would overclaim true native).
 */
const RENDER_MATURITY: MaturityStatus = "pragmatic-first";

/** The default native platform the wrap targets when the route does not specify one. */
const DEFAULT_PLATFORM: NativeShellArtifact["platform"] = "android";

/** Length (hex chars) of the content digest in a synthesized web-build ref. */
const WEB_BUILD_DIGEST_LEN = 12;

/** The stable prefix every synthesized web-build ref carries (the build step keys on this seam). */
export const WEB_BUILD_REF_PREFIX = "ever-web-build:" as const;

/** Human-readable target description `0 targets` can print alongside the maturity (honest phrasing). */
export const RENDER_MOBILE_DESCRIPTION =
  "Mobile via Capacitor wrap of the inert web build (pragmatic-first); the page content IS the web " +
  "build. First-class native deferred.";

/**
 * Synthesize a content-stable web-build ref for a plan + route, creds-free. The real ref is the
 * handle/digest of the deployed web build; here we derive an id of the SAME shape from the inputs that
 * define the build deterministically — the plan's catalog coordinates and the route url — so the ref:
 *   - is DETERMINISTIC for a fixed plan + route (NFR-001),
 *   - CHANGES when the build's inputs change (a catalog bump / different route → new digest),
 * while keeping the `ever-web-build:` prefix the build step / scaffold key on. Format:
 *   `ever-web-build:<url-token>@<sha256-12hex>`
 */
export function synthesizeWebBuildRef(plan: UIPlan, routeUrl: string): string {
  const digestInput = [plan.catalogId, plan.catalogVersion, routeUrl].join(" ");
  const digest = createHash("sha256")
    .update(digestInput, "utf8")
    .digest("hex")
    .slice(0, WEB_BUILD_DIGEST_LEN);
  // A filesystem/url-safe token from the route (defensive: routes are already url-shaped).
  const urlToken = routeUrl.replace(/[^A-Za-z0-9/_-]/g, "_").replace(/^\/+|\/+$/g, "") || "index";
  return `${WEB_BUILD_REF_PREFIX}${urlToken}@${digest}`;
}

/** Options for {@link createMobileRendererPlugin} (all additive). */
export interface MobileRendererOptions {
  /**
   * The native platform the Capacitor wrap targets (`ios` | `android`). Default `"android"`. A route
   * does not yet carry a platform in the `mobile` lowering input, so it is a renderer-level choice.
   */
  readonly platform?: NativeShellArtifact["platform"];
  /**
   * Forwarded to the underlying kit-html web lowering (e.g. a custom href/text vocab, or
   * `{ encapsulate: "shadow" }`). Omitting it reproduces the kit-html `site` web build EXACTLY, so the
   * mobile page content is byte-identical to the default web output (FR-006).
   */
  readonly web?: RenderHtmlOptions;
  /** Forwarded to {@link emitCapacitorScaffold} for app identity (appId/appName/webDir). Additive. */
  readonly scaffold?: CapacitorScaffoldOptions;
}

/**
 * Build the OPT-IN mobile {@link RendererPlugin} for `mode: 'mobile'`. Registered against kit-html's
 * renderer registry (via ./plugin.ts's `RenderKitContribution`), so an author's `output: mobile`
 * lowers through it with no core change.
 *
 * `lower` DELEGATES the HTML to kit-html's `site` web lowering (so the mobile page content IS the
 * inert web build — FR-006, and the HTML is byte-identical to the web build of the same plan), then
 * attaches a {@link NativeShellArtifact} describing the Capacitor wrap of that web build. The
 * Capacitor scaffold FILES for the artifact are produced separately by {@link emitCapacitorScaffold}
 * (a build step writes them); the lowering itself stays pure (no IO).
 */
export function createMobileRendererPlugin(options: MobileRendererOptions = {}): RendererPlugin {
  const platform = options.platform ?? DEFAULT_PLATFORM;
  // The kit-html web lowering we DELEGATE to — the SAME inert `renderHtml` stack the `site` default
  // runs (reuse, never re-implement). Built once; `lower` is deterministic per fixed input.
  const siteRenderer = createSiteRendererPlugin(options.web);
  return {
    mode: RENDER_MODE,
    hydration: RENDER_HYDRATION,
    maturity: RENDER_MATURITY,
    async lower(input: LowerInput): Promise<LowerResult> {
      // The mobile page content IS the inert web build (FR-006): delegate to kit-html's `site`
      // lowering for byte-identical HTML rather than re-rendering it here.
      const web = await siteRenderer.lower(input);
      const webBuildRef = synthesizeWebBuildRef(input.plan, input.route.url);
      const shell: NativeShellArtifact = { platform, webBuildRef };
      // `html` is exactly what the web build produced; `shell` describes the Capacitor wrap of it.
      const result: LowerResult = { ...(web.html !== undefined ? { html: web.html } : {}), shell };
      return result;
    },
  };
}

/**
 * Emit the Capacitor scaffold FILES for the wrap described by a {@link NativeShellArtifact} — the
 * thin re-export a build step calls after `lower()` returns its `shell`. Pure data; deterministic.
 */
export function emitScaffoldForArtifact(
  artifact: NativeShellArtifact,
  options?: CapacitorScaffoldOptions,
): ScaffoldFile[] {
  return emitCapacitorScaffold(artifact, options);
}

/** The default mobile renderer plugin instance (android wrap, default web build). */
export const mobileRendererPlugin: RendererPlugin = createMobileRendererPlugin();
