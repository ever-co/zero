/**
 * test/live/live-creds.ts — auto-load live credentials for the GATED Eve runtime live leg (T038).
 *
 * The live test in this directory drives a REAL `eve start` subprocess + the REAL `eve/client` (via the
 * plugin's public surface only). It MUST stay green on a creds-free checkout (it SKIPS) and run for real
 * when a model credential is discoverable. This helper mirrors the `@ever-zero/plugin-sandbox-vercel`
 * precedent: it discovers the workspace `.config` dir (`EVER_TEST_CONFIG_DIR`, or `Workspace/.config` at or above cwd), loads every
 * `KEY=value` line into `process.env` WITHOUT overwriting anything already set, and exposes a tiny
 * `hasCred(...)` predicate the test gates on via `it.skipIf(!hasCred(...))`.
 *
 * No secret value is ever hard-coded here; the loader only reads files already on disk and never logs a
 * value. When the config dir is absent (a fresh checkout), `hasCred` returns false and the live test
 * SKIPS — the package stays green.
 */

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";

function configDir(): string | null {
  const env = process.env.EVER_TEST_CONFIG_DIR;
  if (env !== undefined) return env && existsSync(env) ? env : null;
  let d = process.cwd();
  for (let i = 0; i < 9; i++) {
    const c = join(d, "Workspace", ".config");
    if (existsSync(c)) return c;
    const up = dirname(d);
    if (up === d) break;
    d = up;
  }
  return null;
}

let loaded = false;
export function loadCreds(): void {
  if (loaded) return;
  loaded = true;
  const dir = configDir();
  if (!dir) return;
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".env")) continue;
    for (const line of readFileSync(join(dir, f), "utf8").split(/\r?\n/)) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
}

/** True only when EVERY named credential is present + non-blank (blank ⇒ absent, NFR-002). */
export function hasCred(...keys: string[]): boolean {
  loadCreds();
  return keys.every((k) => {
    const v = process.env[k];
    return typeof v === "string" && v.trim() !== "";
  });
}

/**
 * True only when the OPTIONAL `eve`/`eve/client` dependency is resolvable in THIS environment. The live
 * leg needs the real Eve toolchain present; on a checkout where `eve` is not installed (the creds-free
 * default of THIS worktree) it returns false and the live test SKIPS cleanly — never a hard failure.
 */
export async function eveInstalled(): Promise<boolean> {
  try {
    await import("eve/client" as string);
    return true;
  } catch {
    return false;
  }
}
