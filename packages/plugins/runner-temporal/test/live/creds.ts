/**
 * Live-credentials loader for the `@ever-zero/plugin-runner-temporal` LIVE suite (test/live/**).
 *
 * Mirrors `apps/cli/test/live/creds.ts` (the repo's live-cred convention): walk up from cwd to the
 * `Workspace/.config/` folder (or `EVER_TEST_CONFIG_DIR`), read every `*.env` there, and lift each `KEY=value` into
 * `process.env` WITHOUT overwriting a value already present. `hasCred(...keys)` is true only when
 * EVERY named key resolves to a non-empty value — the `describe.skipIf(!hasCred("TEMPORAL_API_KEY"))`
 * gate the LIVE specs use. No network, no secret echo; the default suite stays creds-free skip-green.
 */

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';

/** Find the credentials folder: `EVER_TEST_CONFIG_DIR` if set, else a `Workspace/.config` folder at or above cwd. */
function configDir(): string | null {
  const e = process.env.EVER_TEST_CONFIG_DIR;
  if (e !== undefined) return e && existsSync(e) ? e : null;
  let d = process.cwd();
  for (let i = 0; i < 9; i++) {
    const c = join(d, 'Workspace', '.config');
    if (existsSync(c)) return c;
    const u = dirname(d);
    if (u === d) break;
    d = u;
  }
  return null;
}

let L = false;
/** Lift every `KEY=value` from the local `*.env` credentials folder into `process.env` (once; never overwrites). */
export function loadCreds(): void {
  if (L) return;
  L = true;
  const dir = configDir();
  if (!dir) return;
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.env')) continue;
    for (const ln of readFileSync(join(dir, f), 'utf8').split(/\r?\n/)) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(ln.trim());
      if (!m) continue;
      const key = m[1]!;
      const val = m[2] ?? '';
      // Treat an EMPTY-STRING env var as unset (a bulk sweep may define `KEY=""`), so the real
      // `.config` value is not shadowed and the live test is not wrongly SKIPPED.
      const cur = process.env[key];
      if (cur === undefined || cur === '') process.env[key] = val.replace(/^["']|["']$/g, '');
    }
  }
}

/** True iff every named credential resolves to a non-empty value (auto-loads creds first). */
export function hasCred(...k: string[]): boolean {
  loadCreds();
  return k.every((x) => {
    const v = process.env[x];
    return typeof v === 'string' && v.trim().length > 0;
  });
}
