/**
 * test/live/live-creds.ts — auto-load live credentials for the GATED 17a-4 recordkeeping test (T019).
 *
 * The live recordkeeping test in this directory hits a REAL external WORM/archive transport. It MUST
 * stay green when no credential is present (so CI / a creds-free checkout runs clean) AND run for real
 * when the transport secret is available. This helper discovers the workspace `.config` dir (`EVER_TEST_CONFIG_DIR`,
 * or `Workspace/.config` at or above cwd), loads every `KEY=value` line
 * into `process.env` WITHOUT overwriting anything already set, and exposes a tiny `hasCred(...)`
 * predicate the test gates on via `it.skipIf(!hasCred(...))`.
 *
 * No secret value is hard-coded here; the loader only reads files that already exist on disk and never
 * logs a value. When the config dir is absent (a fresh checkout), `hasCred` returns false and the live
 * test SKIPS — the package stays green. Mirrors @ever-zero/deploy-vercel/test/live/live-creds.ts.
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
      if (m && process.env[m[1]!] === undefined) {
        process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, "");
      }
    }
  }
}

export function hasCred(...keys: string[]): boolean {
  loadCreds();
  return keys.every((k) => !!process.env[k]);
}
