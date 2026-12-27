/**
 * The Capacitor scaffold emitter — turns a {@link NativeShellArtifact} into the FILES a build step
 * writes to package the inert web build into an ios/android Capacitor project (spec 018, FR-006).
 *
 * Feature 018-output-modes (FR-006 "the pragmatic first path wraps the web build inside a native
 * shell"; §61 "Output modes: from page to web app to mobile", Table 32). The mobile renderer
 * (../render-mobile.ts) lowers the ONE IR to the SAME inert web build as the kit-html `site` default
 * and announces a `NativeShellArtifact { platform, webBuildRef }`. THIS module is the deterministic
 * scaffold generator: given that artifact (+ a few additive app-identity knobs), it returns the set
 * of plain text files — `capacitor.config.json` + a `www/` wrapper `index.html` (and a README) — that
 * a downstream build step writes to disk and feeds to the Capacitor CLI to produce the real native
 * project referencing `webBuildRef`.
 *
 * SCOPE (explicit, honest): this stops at the SCAFFOLD + artifact descriptor. It does NOT shell out
 * to `npx cap add ios/android`, does NOT compile a native binary, and pulls NO native toolchain — that
 * is out of CI scope (a real device/SDK is required) and would break the creds-free, OSS-default boot.
 * The output is pure DATA: strings only, no IO, no network, deterministic for fixed input (NFR-001).
 */

import type { NativeShellArtifact } from "@ever-zero/kit-html";

/** A single emitted scaffold file: a repo-relative path + its full text content (inert data). */
export interface ScaffoldFile {
  /** POSIX, repo-relative path the build step writes this file to (e.g. `capacitor.config.json`). */
  readonly path: string;
  /** The file's full text content. */
  readonly content: string;
}

/** Additive app-identity knobs for the scaffold. All default to deterministic, safe values. */
export interface CapacitorScaffoldOptions {
  /** Reverse-DNS Capacitor `appId` (e.g. `com.example.app`). Default `"co.ever.zero"`. */
  readonly appId?: string;
  /** Human-readable app name shown on the device. Default `"Ever Zero App"`. */
  readonly appName?: string;
  /**
   * Directory (relative to the Capacitor project root) Capacitor serves the web build from — the
   * `webDir`. The {@link NativeShellArtifact.webBuildRef} contents are copied here by the build step.
   * Default `"www"`.
   */
  readonly webDir?: string;
}

const DEFAULT_APP_ID = "co.ever.zero";
const DEFAULT_APP_NAME = "Ever Zero App";
const DEFAULT_WEB_DIR = "www";

/** Resolve the options to their concrete, deterministic values. */
interface ResolvedScaffoldOptions {
  readonly appId: string;
  readonly appName: string;
  readonly webDir: string;
}

function resolveOptions(options?: CapacitorScaffoldOptions): ResolvedScaffoldOptions {
  return {
    appId: options?.appId ?? DEFAULT_APP_ID,
    appName: options?.appName ?? DEFAULT_APP_NAME,
    webDir: options?.webDir ?? DEFAULT_WEB_DIR,
  };
}

/** JSON-string a value with a stable 2-space indent + trailing newline (deterministic, NFR-001). */
function stableJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/**
 * Build the `capacitor.config.json` for the wrap. The `server.webBuildRef` field is an ADDITIVE,
 * Ever Zero-specific annotation recording WHICH web build this scaffold wraps (the artifact's
 * {@link NativeShellArtifact.webBuildRef}) — the Capacitor CLI ignores unknown `server` keys, and the
 * downstream build step reads it to know which build to copy into `webDir`. The standard fields
 * (`appId`, `appName`, `webDir`) drive Capacitor itself.
 */
export function capacitorConfig(
  artifact: NativeShellArtifact,
  options?: CapacitorScaffoldOptions,
): ScaffoldFile {
  const opts = resolveOptions(options);
  const config = {
    appId: opts.appId,
    appName: opts.appName,
    webDir: opts.webDir,
    // Record the platform + the exact web build this wrap targets (additive Ever Zero annotations).
    platform: artifact.platform,
    server: {
      androidScheme: "https",
      webBuildRef: artifact.webBuildRef,
    },
  };
  return { path: "capacitor.config.json", content: stableJson(config) };
}

/**
 * The `www/` wrapper `index.html` — the entry document Capacitor loads in the native WebView. It is
 * an INERT shell that hosts the inert web build (`webBuildRef`): a viewport-meta'd document whose body
 * carries a `data-ever-web-build` marker pointing at the wrapped build, so the build step (or a
 * loader) knows which build to inline/serve. No `<iframe>`, no inline executable `<script>` — the
 * no-iframe / inert contract (Constitution P6) holds on the mobile shell too. The web build's own
 * inert markup is copied into `webDir` alongside this wrapper by the build step.
 */
export function wwwIndexHtml(
  artifact: NativeShellArtifact,
  options?: CapacitorScaffoldOptions,
): ScaffoldFile {
  const opts = resolveOptions(options);
  // Attributes are escaped via a minimal, deterministic encoder so a ref/name can never break the
  // attribute or inject markup (the inert contract extends to the shell's own attributes).
  const html =
    `<!doctype html>\n` +
    `<html lang="en">\n` +
    `<head>\n` +
    `<meta charset="utf-8" />\n` +
    `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />\n` +
    `<title>${escapeHtmlText(opts.appName)}</title>\n` +
    `</head>\n` +
    `<body data-ever-mobile-shell="capacitor" data-ever-platform="${escapeAttr(artifact.platform)}" ` +
    `data-ever-web-build="${escapeAttr(artifact.webBuildRef)}">\n` +
    `<div id="app" data-ever-web-build-root></div>\n` +
    `</body>\n` +
    `</html>\n`;
  return { path: `${opts.webDir}/index.html`, content: html };
}

/** A short README documenting the scaffold + the explicit "stops at scaffold, no native compile" scope. */
export function scaffoldReadme(
  artifact: NativeShellArtifact,
  options?: CapacitorScaffoldOptions,
): ScaffoldFile {
  const opts = resolveOptions(options);
  const content =
    `# Capacitor mobile shell (generated by @ever-zero/render-mobile)\n\n` +
    `This is the PRAGMATIC-FIRST mobile path (spec 018, FR-006): the inert web build is wrapped in a\n` +
    `Capacitor native shell. The page content IS the inert web build — identical to the \`site\` output.\n\n` +
    `- **platform**: \`${opts.appId}\` → ${artifact.platform}\n` +
    `- **webBuildRef**: \`${artifact.webBuildRef}\` (the web build this shell wraps)\n` +
    `- **webDir**: \`${opts.webDir}\`\n\n` +
    `## Scope\n\n` +
    `\`@ever-zero/render-mobile\` stops at this SCAFFOLD + the \`NativeShellArtifact\` descriptor. It does NOT\n` +
    `run \`npx cap add ${artifact.platform}\`, does NOT compile a native binary, and pulls NO native\n` +
    `toolchain (a device/SDK is required, out of CI scope). To finish the wrap, a build step writes\n` +
    `these files, copies the \`${artifact.webBuildRef}\` build into \`${opts.webDir}/\`, then runs the\n` +
    `Capacitor CLI:\n\n` +
    "```sh\n" +
    `npm i @capacitor/core @capacitor/cli\n` +
    `npx cap add ${artifact.platform}\n` +
    `npx cap sync\n` +
    "```\n";
  return { path: `${opts.webDir}/EVER_MOBILE_README.md`, content };
}

/**
 * Emit the FULL deterministic Capacitor scaffold for a {@link NativeShellArtifact}: the
 * `capacitor.config.json`, the `www/` wrapper `index.html`, and the scope README — the file set a
 * downstream build step writes to disk to package the inert web build into an ios/android Capacitor
 * project referencing `webBuildRef`. Pure data; deterministic for fixed input (NFR-001).
 */
export function emitCapacitorScaffold(
  artifact: NativeShellArtifact,
  options?: CapacitorScaffoldOptions,
): ScaffoldFile[] {
  return [
    capacitorConfig(artifact, options),
    wwwIndexHtml(artifact, options),
    scaffoldReadme(artifact, options),
  ];
}

// --- Minimal, deterministic, self-contained inert encoders (no kit-html escape import needed) ------
// The shell's own attributes/text must not be able to break out of the document. These are a tiny,
// purpose-built encoder for the few values the scaffold inlines (platform, webBuildRef, app name);
// they mirror kit-html's escaping intent without coupling the scaffold to the renderer internals.

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
