/**
 * Open the served dashboard URL in the user's default browser — cross-platform, no-op in headless/CI.
 *
 * Dependency-free: shells out to the OS opener (`start` on Windows, `open` on macOS, `xdg-open` on
 * Linux). In a headless/CI environment (no DISPLAY, or `CI`/`EVER_NO_OPEN` set) it returns `false`
 * without throwing, so `0 ui` still prints the URL for the user to open manually.
 */
import { spawn } from 'node:child_process';
import { platform } from 'node:os';

/** URL schemes the opener will launch — restricted to web URLs so no arbitrary handler can run. */
const OPENABLE_SCHEMES = new Set(['http:', 'https:']);

/** True when we should NOT try to launch a browser (CI / explicit opt-out / no display on Linux). */
export function isHeadless(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env['EVER_NO_OPEN'] || env['CI']) return true;
  if (platform() === 'linux' && !env['DISPLAY'] && !env['WAYLAND_DISPLAY']) return true;
  return false;
}

/**
 * Is `url` a web URL the opener is allowed to launch? Only absolute `http:`/`https:` URLs qualify, so
 * a non-web scheme (e.g. `file:`, `javascript:`) is never handed to the OS opener.
 */
export function isOpenableUrl(url: string): boolean {
  try {
    return OPENABLE_SCHEMES.has(new URL(url).protocol);
  } catch {
    return false;
  }
}

/**
 * Open `url` in the default browser. Returns `true` if an opener was launched, `false` if skipped
 * (headless, or a non-web URL). Never rejects on opener failure — the caller has already printed the
 * URL. The URL is passed as a distinct argv entry (never interpolated into a shell string), and is
 * validated to be an `http(s)` URL first, so it cannot smuggle a shell command or a foreign scheme.
 */
export async function openBrowser(url: string, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  if (isHeadless(env)) return false;
  // Only ever launch a web URL — refuse anything that isn't an absolute http(s) URL.
  if (!isOpenableUrl(url)) return false;

  const os = platform();
  // The win32 / darwin / linux opener selection is platform-gated: a single test host only ever
  // exercises its own OS's arm; the other two are unreachable here (covered on their native OS).
  /* v8 ignore next 6 */
  const [cmd, args]: [string, string[]] =
    os === 'win32'
      ? ['cmd', ['/c', 'start', '""', url]]
      : os === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]];

  try {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    child.unref();
    return true;
    /* v8 ignore start -- spawn of a fixed, always-present OS opener does not throw synchronously on a
       normal host; this catch is defense-in-depth so a failed launch degrades to `false` (the caller
       already printed the URL), not reachable in a deterministic test. */
  } catch {
    return false;
  }
  /* v8 ignore stop */
}
