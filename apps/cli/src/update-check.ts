/**
 * update-check — the bare-`0` startup SELF-UPDATE offer.
 *
 * When a real human opens the interactive bare-`0` console, quietly check (at most once/day) whether a
 * newer `ever-zero-cli` is published; if so, OFFER to update. On "yes" run a global update + restart (the
 * caller re-execs `0`); on "no" skip and continue into the console. Mirrors the offline-AI offer
 * (`local-ai-offer.ts`): every IO leg is an injectable seam defaulting to the real impl, and the whole
 * flow is FAIL-SAFE — a missing version, dead/slow/auth-gated registry, or a failed install NEVER
 * blocks or crashes the console boot; the worst case is "launch as before".
 *
 * Gating (FR-002 determinism — never prompt or self-mutate in automation):
 *   - REAL local TTY only (`process.stdin.isTTY === true`) — the hosted/relayed console
 *     (`EVER_FORCE_CONSOLE=1`, non-TTY) and CI/piped runs are excluded; they can't sensibly answer a
 *     y/n or restart in place.
 *   - hard opt-out via `EVER_NO_UPDATE_CHECK=1`, and `CI` is honored as a skip.
 *   - a loop guard (`EVER_SELF_UPDATE_JUST_RAN=1`) the caller sets before re-exec so the freshly
 *     updated process never re-checks.
 *   - throttled to once per {@link UPDATE_CHECK_TTL_MS} via a per-user cache file, so the network
 *     probe (and any nag) happens at most daily, not on every launch.
 *
 * Creds-free by default: the version probe is `npm view ever-zero-cli version`, which honors the user's
 * already-configured `.npmrc` auth (the same mechanism `scripts/publish-bumped.mjs` relies on so the
 * RESTRICTED/private `@ever-zero/*` packages resolve). With no auth / offline it simply yields no version
 * and the offer is silently skipped.
 */

import { exec, spawnSync } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { promptYesNo, type PromptDeps } from "./prompts.js";
import { withLatestTag } from "./package-manager.js";

const execAsync = promisify(exec);

/** The package the running `0` binary ships as — the self-update target. */
export const PKG_NAME = "ever-zero-cli";
/** Throttle window: probe the registry + (re-)offer at most once per 24h. */
export const UPDATE_CHECK_TTL_MS = 24 * 60 * 60 * 1000;
/** Short, fail-safe timeout for the `npm view` version probe (npm cold-start ~1s; never block boot). */
export const DEFAULT_FETCH_TIMEOUT_MS = 4_000;
/** Hard opt-out: set `EVER_NO_UPDATE_CHECK=1` to disable the startup update check entirely. */
export const NO_UPDATE_CHECK_ENV = "EVER_NO_UPDATE_CHECK";
/** Loop guard: set on the re-exec'd child so the freshly-updated process never re-checks. */
export const JUST_RAN_ENV = "EVER_SELF_UPDATE_JUST_RAN";
/** The hosted/relayed-console signal (mirrors bare.ts) — excluded from the self-update offer. */
const FORCE_CONSOLE_ENV = "EVER_FORCE_CONSOLE";

/** The tiny cross-run throttle record persisted to the per-user cache dir. */
export interface UpdateCheckCache {
  /** epoch ms of the last completed check (success OR failure — both throttle the next probe). */
  readonly lastCheck: number;
  /** the latest version seen at that check (empty string when the probe yielded nothing). */
  readonly latestVersion: string;
}

/** The structured result of {@link maybeOfferSelfUpdate} — the caller (bare.ts) acts on `updated`. */
export interface UpdateCheckOutcome {
  /** the running `0` version (null when it could not be determined → the check was skipped). */
  readonly currentVersion: string | null;
  /** the latest published version seen this run (null when not stale / not fetched / probe failed). */
  readonly latestVersion: string | null;
  /** true when a newer version was found AND the user was prompted. */
  readonly offered: boolean;
  /** true when the user accepted the update prompt. */
  readonly accepted: boolean;
  /** true when the global update actually succeeded — the caller should restart (`0` re-exec). */
  readonly updated: boolean;
}

/** The outcome of the global package-manager update spawn. */
export interface UpdateRunResult {
  /** true only when the global install exited 0. */
  readonly ok: boolean;
}

/** Injectable seams so the whole offer is unit-testable with zero network / process / clock. */
export interface UpdateCheckDeps {
  /** clock — defaults to `Date.now`. */
  now?: () => number;
  /** the throttle cache file path — defaults to {@link defaultCacheFile}. */
  cacheFile?: string;
  /** read the throttle cache — defaults to {@link readCache} (null on missing/corrupt). */
  readCache?: (file: string) => UpdateCheckCache | null;
  /** write the throttle cache — defaults to {@link writeCache} (best-effort, never throws). */
  writeCache?: (file: string, cache: UpdateCheckCache) => void;
  /** the running `0` version — defaults to {@link readOwnVersion}. */
  runningVersion?: () => string | null;
  /** fetch the latest published version — defaults to a fail-safe `npm view` probe. */
  fetchLatest?: (pkg: string, timeoutMs: number) => Promise<string | null>;
  /** the y/n confirm — defaults to {@link promptYesNo}; receives the message + default. */
  confirm?: (message: string, defaultYes: boolean) => Promise<boolean>;
  /** run the GLOBAL `ever-zero-cli@latest` update — defaults to `npm install -g`. */
  runUpdate?: () => Promise<UpdateRunResult>;
  /** whether this is a real interactive terminal — defaults to `process.stdin.isTTY === true`. */
  isInteractive?: boolean;
  /** the probe timeout — defaults to {@link DEFAULT_FETCH_TIMEOUT_MS}. */
  timeoutMs?: number;
  /** prompt I/O streams (test injection), forwarded to the default confirm. */
  prompt?: PromptDeps;
  /** structured line logger — defaults to stdout. */
  log?: (line: string) => void;
}

/**
 * Whether the bare-`0` startup self-update check should run for this process. REAL local TTY only,
 * never in CI / piped / hosted-relay sessions, honoring the explicit opt-out + the re-exec loop guard.
 */
export function shouldRunUpdateCheck(
  env: NodeJS.ProcessEnv,
  stdin: Pick<NodeJS.ReadStream, "isTTY">,
): boolean {
  if (stdin.isTTY !== true) return false; // a real terminal a human can answer + that re-exec replaces.
  if (env[FORCE_CONSOLE_ENV] === "1") return false; // hosted/relayed console — can't self-update in place.
  if (env.CI) return false; // CI / automation.
  if (env[NO_UPDATE_CHECK_ENV] === "1") return false; // explicit opt-out.
  if (env[JUST_RAN_ENV] === "1") return false; // just re-exec'd after an update — don't re-check.
  return true;
}

/** Parsed `MAJOR.MINOR.PATCH(-prerelease)` (build metadata stripped). */
interface ParsedSemver {
  readonly core: readonly [number, number, number];
  readonly pre: readonly string[] | null;
}

/** Parse a plain semver string; returns null when it is not `x.y.z(-pre)(+build)`. */
function parseSemver(v: string): ParsedSemver | null {
  const cleaned = v.trim().replace(/^v/, "").split("+", 1)[0] ?? "";
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(cleaned);
  if (!m) return null;
  return {
    core: [Number(m[1]), Number(m[2]), Number(m[3])],
    pre: m[4] !== undefined ? m[4].split(".") : null,
  };
}

/** Compare two prerelease identifier lists per semver §11 precedence. */
function comparePrerelease(a: readonly string[], b: readonly string[]): number {
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const ai = a[i];
    const bi = b[i];
    if (ai === undefined) return -1; // a has fewer fields ⇒ lower precedence.
    if (bi === undefined) return 1;
    const an = /^\d+$/.test(ai);
    const bn = /^\d+$/.test(bi);
    if (an && bn) {
      const d = Number(ai) - Number(bi);
      if (d !== 0) return d < 0 ? -1 : 1;
    } else if (an !== bn) {
      return an ? -1 : 1; // numeric identifiers always rank lower than alphanumeric.
    } else if (ai !== bi) {
      return ai < bi ? -1 : 1; // ASCII lexical.
    }
  }
  return 0;
}

/** Compare two semver strings: -1 (a<b), 0 (equal), 1 (a>b), or null when either is unparseable. */
export function compareSemver(a: string, b: string): number | null {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < 3; i++) {
    const da = pa.core[i] ?? 0;
    const db = pb.core[i] ?? 0;
    if (da !== db) return da < db ? -1 : 1;
  }
  if (!pa.pre && !pb.pre) return 0;
  if (!pa.pre) return 1; // a is a release, b is a prerelease ⇒ a is greater.
  if (!pb.pre) return -1;
  return comparePrerelease(pa.pre, pb.pre);
}

/** True when `candidate` is a strictly newer (publishable upgrade) version than `current`. */
export function isNewerVersion(candidate: string, current: string): boolean {
  return compareSemver(candidate, current) === 1;
}

/**
 * The per-user cache file for the throttle record (XDG-aware, cross-platform; NOT the data repo).
 * `platform` is injectable so all three OS branches are deterministically unit-testable on one host.
 */
export function defaultCacheFile(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  const home = os.homedir();
  let base: string;
  if (platform === "win32") {
    base = env.LOCALAPPDATA || path.join(home, "AppData", "Local");
  } else if (platform === "darwin") {
    base = path.join(home, "Library", "Caches");
  } else {
    base = env.XDG_CACHE_HOME || path.join(home, ".cache");
  }
  return path.join(base, "ever", "update-check.json");
}

/** Read the throttle cache; returns null on missing / unreadable / corrupt / wrong-shape (never throws). */
export function readCache(file: string): UpdateCheckCache | null {
  try {
    const obj = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    if (obj && typeof obj.lastCheck === "number" && typeof obj.latestVersion === "string") {
      return { lastCheck: obj.lastCheck, latestVersion: obj.latestVersion };
    }
    return null;
  } catch {
    return null;
  }
}

/** Write the throttle cache best-effort; a read-only HOME / sandboxed fs must NEVER crash the console. */
export function writeCache(file: string, cache: UpdateCheckCache): void {
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(cache), "utf8");
  } catch {
    /* best-effort: a failed throttle write just means we re-check sooner — never fatal. */
  }
}

/** True when there is no cache or the last check is older than `ttlMs` (so a fresh probe is due). */
export function isStale(cache: UpdateCheckCache | null, now: number, ttlMs = UPDATE_CHECK_TTL_MS): boolean {
  if (!cache) return true;
  return now - cache.lastCheck >= ttlMs;
}

/**
 * Read the running `0`'s own version from `ever-zero-cli`'s package.json. Resolves relative to THIS module
 * (`../package.json` from both `src/update-check.ts` under tsx and the published `dist/update-check.js`),
 * so it reports the truthful installed version — NOT the stale `index.ts` VERSION placeholder. Null on
 * any failure (skip the check rather than guess).
 */
export function readOwnVersion(): string | null {
  try {
    const require = createRequire(import.meta.url);
    const pkg = require("../package.json") as { version?: unknown };
    return typeof pkg.version === "string" ? pkg.version : null;
  } catch {
    return null;
  }
}

/**
 * Fail-safe `npm view <pkg> version` probe. Async (non-blocking) with a short kill-timeout; honors the
 * user's configured registry + `.npmrc` auth (so a private registry works). ANY
 * error/timeout/empty/404/offline → null (treated as "no newer version", silently skip). `shell` on
 * win32 because `npm` is a `.cmd` shim there.
 */
/** An injectable `exec` seam (the parse/fail-safe logic is testable without spawning a real `npm`). */
export type ExecImpl = (command: string, options: { timeout: number; windowsHide: boolean }) => Promise<{ stdout: string | Buffer }>;

export async function fetchLatestVersion(
  pkg: string = PKG_NAME,
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS,
  execImpl: ExecImpl = execAsync,
): Promise<string | null> {
  try {
    // A SHELL command STRING (not a binary + args array) so `npm` resolves through the shell's PATH
    // lookup (incl. the Windows `.cmd` shim via PATHEXT) without the `shell:true` + args-array
    // deprecation (DEP0190). `pkg` is a fixed constant (`ever-zero-cli`), never operator free-text.
    const { stdout } = await execImpl(`npm view ${pkg} version`, {
      timeout: timeoutMs,
      windowsHide: true,
    });
    const v = String(stdout).trim();
    return v.length > 0 ? v : null;
  } catch {
    return null;
  }
}

/**
 * Run the GLOBAL self-update: `npm install -g ever-zero-cli@latest`. npm is the universal floor (always
 * present with Node, the CLI's default per CLAUDE.md) and the correct target for a globally-installed
 * `0` — the project package-manager (`detectPackageManager(cwd)`) answers the wrong question (the
 * project's lockfile, not how `0` was installed). Inherits stdio so the user sees npm's progress; ok
 * only when it exits 0. Never throws.
 */
/** An injectable `spawnSync` seam (the exit-code mapping is testable without a real global install). */
export type SpawnSyncImpl = (
  command: string,
  options: { stdio: "inherit"; shell: true; windowsHide: true },
) => { status: number | null; error?: Error };

export async function runGlobalUpdate(spawnImpl: SpawnSyncImpl = spawnSync as unknown as SpawnSyncImpl): Promise<UpdateRunResult> {
  try {
    const spec = withLatestTag(PKG_NAME); // → "ever-zero-cli@latest"
    // A shell command STRING (no args array) so the Windows `.cmd` shim resolves and the `shell:true`
    // args-array deprecation (DEP0190) is avoided; `spec` is built from a fixed constant. `inherit` so
    // the user watches npm's real progress.
    const result = spawnImpl(`npm install -g ${spec}`, {
      stdio: "inherit",
      shell: true,
      windowsHide: true,
    });
    if (result.error) return { ok: false };
    return { ok: (result.status ?? 1) === 0 };
  } catch {
    return { ok: false };
  }
}

const NONE: UpdateCheckOutcome = {
  currentVersion: null,
  latestVersion: null,
  offered: false,
  accepted: false,
  updated: false,
};

/**
 * The bare-`0` startup self-update offer. NEVER throws and NEVER blocks the console: every leg degrades
 * to a structured no-op outcome. Flow: skip if not interactive → read running version → throttle (skip
 * if a check happened within the TTL) → probe latest (fail-safe) → ALWAYS record the throttle write so
 * the next 24h are quiet → if a strictly-newer version exists, prompt y/n → on accept run the global
 * update and report `updated` so the caller can restart; on decline / failure / offline return without
 * mutating anything. The actual re-exec lives in the caller (bare.ts `reExecBareZero`).
 */
export async function maybeOfferSelfUpdate(deps: UpdateCheckDeps = {}): Promise<UpdateCheckOutcome> {
  const now = deps.now ?? (() => Date.now());
  const cacheFile = deps.cacheFile ?? defaultCacheFile();
  const read = deps.readCache ?? readCache;
  const write = deps.writeCache ?? writeCache;
  const getVersion = deps.runningVersion ?? readOwnVersion;
  const fetchLatest = deps.fetchLatest ?? fetchLatestVersion;
  const runUpdate = deps.runUpdate ?? runGlobalUpdate;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
  const isInteractive = deps.isInteractive ?? process.stdin.isTTY === true;
  const log = deps.log ?? ((line: string) => process.stdout.write(`${line}\n`));
  const confirm =
    deps.confirm ??
    ((message: string, defaultYes: boolean) =>
      promptYesNo(message, { defaultYes, ...(deps.prompt ?? {}) }));

  // Belt-and-suspenders: never probe/prompt/install on a non-interactive process (the caller gate is
  // the primary guard; this keeps the module self-safe if called directly).
  if (!isInteractive) return NONE;

  const current = getVersion();
  if (!current) return NONE; // can't determine the running version → don't guess, skip.

  const cache = read(cacheFile);
  if (!isStale(cache, now())) {
    // Within the throttle window: stay quiet (no network, no prompt) until the TTL elapses.
    return { ...NONE, currentVersion: current, latestVersion: cache?.latestVersion || null };
  }

  let latest: string | null = null;
  try {
    latest = await fetchLatest(PKG_NAME, timeoutMs);
  } catch {
    latest = null;
  }
  // Record the check NOW (success or failure) so we throttle the next probe regardless of the result.
  write(cacheFile, { lastCheck: now(), latestVersion: latest ?? "" });

  if (!latest || !isNewerVersion(latest, current)) {
    return { ...NONE, currentVersion: current, latestVersion: latest };
  }

  // A strictly-newer version is published — offer to update (ENTER = yes).
  const accepted = await confirm(
    `A newer 0 is available (${current} → ${latest}). Update now? [Y/n] `,
    true,
  );
  if (!accepted) {
    // Silent decline (matches the local-AI offer): the throttle already prevents re-nagging for the TTL,
    // and the manual `npm install -g ever-zero-cli@latest` command is documented — no extra startup noise.
    return { currentVersion: current, latestVersion: latest, offered: true, accepted: false, updated: false };
  }

  log(`Updating 0 to ${latest}…`);
  let result: UpdateRunResult;
  try {
    result = await runUpdate();
  } catch {
    result = { ok: false };
  }
  if (!result.ok) {
    log(`Could not update automatically. Run this yourself: npm install -g ${PKG_NAME}@latest`);
    return { currentVersion: current, latestVersion: latest, offered: true, accepted: true, updated: false };
  }
  return { currentVersion: current, latestVersion: latest, offered: true, accepted: true, updated: true };
}
