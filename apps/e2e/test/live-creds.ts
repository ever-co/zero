/**
 * test/live-creds.ts — auto-load live credentials for the GATED whole-product e2e flows.
 *
 * Most of the new whole-product flows (E-F2/F3/F4) run FULLY OFFLINE (the deterministic floor) and
 * are the creds-free default. A few have a GATED LIVE variant that drives a REAL model through the
 * Vercel AI Gateway (the `@ever-zero/provider-ai-sdk` AgentProvider). Those variants must stay green when
 * no credential is present (so CI / a fresh checkout runs clean) AND run for real when a key exists.
 *
 * This helper bridges that: it discovers the workspace `.config` dir (`EVER_TEST_CONFIG_DIR`, or `Workspace/.config` at or above
 * cwd), lifts every `KEY=value` line into `process.env`
 * WITHOUT overwriting anything already set (an explicitly-exported env wins), and exposes a tiny
 * `hasCred(...)` predicate the flows gate on via `it.skipIf(!hasCred("AI_GATEWAY_API_KEY"))`.
 *
 * No secret value is ever hard-coded or logged here; it only reads files that already exist on disk.
 * When the config dir is absent, `hasCred` returns false and every gated flow SKIPS — the suite stays
 * green. Mirrors the canonical loader used across the monorepo (apps/cli/test/live/creds.ts et al.).
 */

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";

/** Find the credentials folder: `EVER_TEST_CONFIG_DIR` if set, else a `Workspace/.config` folder at or above cwd. */
function configDir(): string | null {
  const e = process.env.EVER_TEST_CONFIG_DIR;
  if (e !== undefined) return e && existsSync(e) ? e : null;
  let d = process.cwd();
  for (let i = 0; i < 9; i++) {
    const c = join(d, "Workspace", ".config");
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
    if (!f.endsWith(".env")) continue;
    for (const ln of readFileSync(join(dir, f), "utf8").split(/\r?\n/)) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(ln.trim());
      if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = (m[2] ?? "").replace(/^["']|["']$/g, "");
    }
  }
}

/** True iff every named credential resolves to a non-empty value (auto-loads creds first). */
export function hasCred(...k: string[]): boolean {
  loadCreds();
  return k.every((x) => {
    const v = process.env[x];
    return typeof v === "string" && v.trim().length > 0;
  });
}
