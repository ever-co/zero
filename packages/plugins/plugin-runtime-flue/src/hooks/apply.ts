/**
 * @ever-zero/plugin-runtime-flue · hooks/apply.ts — the opt-in `apply` predicate (selection parsing).
 *
 * Role (044, FR-019): decide whether the Flue runtime is selected from the host-merged config. The
 *   host/CLI parses `ever.yml` into the kernel `DeclarativeSelection`; the canonical runtime-selection
 *   layer key is `runtime:` (kernel `RUNTIME_SELECTION_LAYER`), with `providers.agent: flue` an
 *   accepted alias the host canonicalizes (CL-4). This predicate reads BOTH forms and matches the value
 *   against the Flue tokens — opt-in only; the native runtime is the OSS default (returns false here).
 *
 * Implemented (T019). Pure + deterministic; no side effects (the kernel never opens ever.yml).
 */

import { matchesFlueToken } from "./select.js";

/** Extract a selection token from a `string | { token } | { name }` selection value. */
function selectionToken(value: unknown): unknown {
  if (typeof value === "string") return value;
  if (value !== null && typeof value === "object") {
    const v = value as { token?: unknown; name?: unknown };
    return v.token ?? v.name;
  }
  return undefined;
}

/**
 * True when the merged config selects the Flue runtime, via either:
 *   - `runtime:` (the canonical selection layer key) — a token string or `{ token }`/`{ name }`; or
 *   - `providers.agent: flue` (the alias the host canonicalizes; CL-4).
 * Opt-in: any non-Flue / absent value returns false (the native runtime wins).
 */
export function flueIsSelected(cfg: unknown): boolean {
  if (cfg === null || typeof cfg !== "object") return false;
  const c = cfg as { runtime?: unknown; providers?: { agent?: unknown } };
  if (matchesFlueToken(selectionToken(c.runtime))) return true;
  if (matchesFlueToken(selectionToken(c.providers?.agent))) return true;
  return false;
}
