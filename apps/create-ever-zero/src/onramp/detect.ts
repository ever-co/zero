/**
 * create-ever-zero — framework detection (FR-011, NFR-007, D3; §24.7, §71.2).
 *
 * The "detected app" branch fires on EXPLICIT, evidence-based signals: a `next.config.*` file, an
 * `astro.config.*` file, or recognized framework deps in `package.json`. The MVP recognizes
 * Next.js and Astro ONLY (NFR-007). Anything else → `framework: null`, which MUST NOT enter the
 * detected-app branch (CL-3 default: fall through to content/empty).
 *
 * M2 (resolved — STAYS in create-ever-zero): the on-ramp ENGINE stays here; `@ever-zero/core` is IO-free by
 *   design. `detectApp` READS the filesystem (it lists the directory and reads `package.json`), so
 *   it belongs in this app, not in core. The shared CONTRACT it returns (`DetectionResult` /
 *   `FrameworkId` / `FrameworkSignal`) lives in `@ever-zero/core/onramp` and is consumed via `./contract.js`.
 * TODO(CL-3): non-Next/Astro frameworks (Vue/Svelte/Remix/…) and a bare package.json fall through
 *   here — see research.md CL-3 for the recommended default (report "no recognized framework").
 */

import { readdir, readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import type { DetectionResult, FrameworkId, FrameworkSignal } from "./contract.js";

/** Config-file stems → framework, matched against `<stem>.<ext>` (any extension). */
const CONFIG_SIGNALS: ReadonlyArray<{
  stem: string;
  source: FrameworkSignal["source"];
  framework: FrameworkId;
}> = [
  { stem: "next.config", source: "next.config", framework: "nextjs" },
  { stem: "astro.config", source: "astro.config", framework: "astro" },
];

/**
 * Recognized config-file extensions for the `<stem>.<ext>` form. Restricting to real module
 * extensions prevents false positives such as `next.config.backup` or `next.config.old` being read
 * as a live framework signal. The bare stem (`next.config` with no extension) is always accepted.
 */
const CONFIG_EXTS: ReadonlySet<string> = new Set([
  ".js",
  ".cjs",
  ".mjs",
  ".ts",
  ".cts",
  ".mts",
  ".json",
]);

/** package.json dependency name → framework. */
const DEP_SIGNALS: Readonly<Record<string, FrameworkId>> = {
  next: "nextjs",
  astro: "astro",
};

/** Extra context the doc surfaces alongside detection (§71.2): SDKs and env hints, as `notes`. */
const NOTE_DEP_HINTS: Readonly<Record<string, string>> = {
  contentful: "Contentful SDK",
  "@contentful/rich-text-react-renderer": "Contentful SDK",
  "@sanity/client": "Sanity SDK",
  prisma: "Prisma ORM",
  "@prisma/client": "Prisma ORM",
};

/** Env files whose presence is surfaced as a (non-determining) note (§71.2). */
const ENV_FILE_NAMES: ReadonlySet<string> = new Set([".env", ".env.local"]);

/**
 * Optional overrides for {@link detectApp}. Defaults reproduce the documented behavior exactly;
 * callers (and future plugins) may widen the recognized signal sets without forking this module.
 * Provided maps EXTEND the built-in tables (they never shrink them), so detection can only gain
 * recognition, never lose it.
 */
export interface DetectOptions {
  /** Additional `dependency → framework` signals to recognize beyond the built-ins. */
  extraDepSignals?: Readonly<Record<string, FrameworkId>>;
  /** Additional `dependency → note` hints to surface beyond the built-ins. */
  extraNoteHints?: Readonly<Record<string, string>>;
}

function readDirSafe(cwd: string): Promise<string[]> {
  return readdir(cwd).catch(() => [] as string[]);
}

interface PackageJson {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

async function readPackageJson(cwd: string): Promise<PackageJson | null> {
  try {
    const raw = await readFile(join(cwd, "package.json"), "utf8");
    const parsed: unknown = JSON.parse(raw);
    // Guard against a non-object package.json (e.g. `null`, an array, a string) so the dependency
    // spreads below can never throw on a malformed file.
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as PackageJson)
      : null;
  } catch {
    return null;
  }
}

/** True when `name` is `<stem>` exactly, or `<stem>.<recognized-ext>`. */
function matchesConfigStem(name: string, stem: string): boolean {
  if (name === stem) return true;
  if (!name.startsWith(stem + ".")) return false;
  return CONFIG_EXTS.has(extname(name).toLowerCase());
}

/**
 * FR-011: identify a Next/Astro app from on-disk signals and report the evidence.
 *
 * Detection is evidence-based: `signals` is non-empty whenever `framework !== null` (data-model §3).
 * Reads only `package.json` and the presence of config files — not arbitrary file contents.
 *
 * @param cwd  Directory to inspect (read-only; never mutated).
 * @param opts Optional additive recognition overrides (see {@link DetectOptions}).
 */
export function detectApp(cwd: string, opts: DetectOptions = {}): Promise<DetectionResult> {
  return detectFromEntries(cwd, readDirSafe(cwd), opts);
}

/** Reuse the classifier's listing, or await the standalone listing alongside the manifest. */
export async function detectFromEntries(
  cwd: string,
  listing: readonly string[] | Promise<readonly string[]>,
  opts: DetectOptions = {},
): Promise<DetectionResult> {
  const [entries, pkg] = await Promise.all([listing, readPackageJson(cwd)]);
  const entrySet = new Set(entries);

  const signals: FrameworkSignal[] = [];
  let framework: FrameworkId | null = null;

  // (1) config-file signals — e.g. next.config.mjs / astro.config.ts. Backup/disabled variants
  //     (next.config.backup, .old, .bak) are NOT matched (see CONFIG_EXTS).
  for (const sig of CONFIG_SIGNALS) {
    const match = entries.find((name) => matchesConfigStem(name, sig.stem));
    if (match) {
      signals.push({ source: sig.source, detail: match });
      framework ??= sig.framework;
    }
  }

  // (2) package.json dependency signals (across dependencies + devDependencies + peerDependencies).
  const allDeps: Record<string, string> = {
    ...(pkg?.dependencies ?? {}),
    ...(pkg?.devDependencies ?? {}),
    ...(pkg?.peerDependencies ?? {}),
  };
  const depSignals: Record<string, FrameworkId> = { ...DEP_SIGNALS, ...opts.extraDepSignals };
  for (const [dep, fw] of Object.entries(depSignals)) {
    const version = allDeps[dep];
    if (version !== undefined) {
      signals.push({ source: "package.json-dependency", detail: `${dep}@${version}` });
      framework ??= fw;
    }
  }

  // (3) notes — surfaced context (§71.2). Non-determining; informational only.
  const noteHints: Record<string, string> = { ...NOTE_DEP_HINTS, ...opts.extraNoteHints };
  const notes: string[] = [];
  for (const [dep, note] of Object.entries(noteHints)) {
    if (allDeps[dep] !== undefined && !notes.includes(note)) notes.push(note);
  }
  for (const envName of ENV_FILE_NAMES) {
    if (entrySet.has(envName)) {
      notes.push("env file present (e.g. DATABASE_URL)");
      break;
    }
  }

  // No recognized Next/Astro signal → null framework; signals are dropped so we never present
  // evidence-free detection. Falls through to the content/empty branch (CL-3).
  if (framework === null) {
    return notes.length > 0 ? { framework: null, signals: [], notes } : { framework: null, signals: [] };
  }

  return notes.length > 0 ? { framework, signals, notes } : { framework, signals };
}
