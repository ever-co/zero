/**
 * T035 — parse the ever.yml `eve:` options block into the kernel `pluginOptions` (host-side; the kernel
 * never opens ever.yml — Principle 1).
 *
 * The CLI is the HOST: it reads ever.yml (already YAML-parsed by `readEverYml`) and threads the OPTIONAL
 * top-level `eve:` block to the kernel as PER-PLUGIN options keyed by the Eve runtime plugin name, so the
 * options reach the Eve `RuntimeProvider` at boot via `RuntimeCtx.options`. The 035 SELECTION layer
 * (`runtime: eve`, projected by `selectionFromEverYml`) picks WHICH runtime wins; THIS module only
 * CARRIES the runtime's own options block alongside it — the kernel resolves the runtime once at boot and
 * passes its options through (`resolve-runtime.ts` `optionsFor`). The kernel still never opens ever.yml.
 *
 * Strictly ADDITIVE / behavior-neutral for every existing repo:
 *   - no `eve:` key, or a non-object `eve:` value ⇒ `undefined` (no pluginOptions threaded; native and
 *     every other runtime are unaffected);
 *   - a present object `eve:` block ⇒ carried VERBATIM (data, never code — Principle 1) under the Eve
 *     plugin name; the runtime's OWN `parseEveConfig` validates the shape + enforces secrets-by-name (P9).
 *
 * This module names Eve only as the integration target of `@ever-zero/plugin-runtime-eve` (043 is an
 * integration spec); the kernel + the rest of the CLI stay generic.
 *
 * ever-zero-cli · apps/cli/src/config/eve-options.ts
 */

/** The canonical Eve runtime plugin name — the key the kernel resolves per-plugin options under. */
export const EVE_PLUGIN_NAME = "@ever-zero/plugin-runtime-eve";

/**
 * Extract the OPTIONAL top-level `eve:` options block from a parsed ever.yml object, or `undefined` when
 * absent / not a plain object. Carried VERBATIM (the runtime validates it via `parseEveConfig`); the
 * input is never mutated (a reviewable data read, Principle 1).
 */
export function eveOptionsFromEverYml(raw: unknown): Record<string, unknown> | undefined {
  if (raw === null || typeof raw !== "object") return undefined;
  const cfg = raw as { eve?: unknown; runtime?: { eve?: unknown } };
  const block = cfg.eve ?? cfg.runtime?.eve;
  if (block === null || typeof block !== "object" || Array.isArray(block)) return undefined;
  return { ...(block as Record<string, unknown>) };
}

/**
 * Project the ever.yml `eve:` block into the kernel `pluginOptions` map (keyed by {@link EVE_PLUGIN_NAME}),
 * or `undefined` when there is no `eve:` block to thread. The kernel passes this plugin's options through
 * to its `boot` context (`RuntimeCtx.options`) once at boot; selection (035) picks the runtime separately.
 * ADDITIVE: an ever.yml without an `eve:` key threads nothing here (every existing boot is unchanged).
 */
export function pluginOptionsFromEverYml(raw: unknown): Record<string, unknown> | undefined {
  const eve = eveOptionsFromEverYml(raw);
  if (eve === undefined) return undefined;
  return { [EVE_PLUGIN_NAME]: eve };
}

const tokens = new Set([EVE_PLUGIN_NAME, "ever-plugin-runtime-eve", "eve"]);

/** 056 FR-001. Accept the 043 agent selector with nested options. Other
 * provider selectors stay with their own hosts. Never infer a runtime from options. */
export function normalizeServiceSelection(raw: unknown):
  { ok: true; value: unknown } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") return { ok: true, value: raw };
  const cfg = raw as Record<string, unknown>;
  const runtime = cfg.runtime;
  const structured = runtime && typeof runtime === "object" && !Array.isArray(runtime)
    ? runtime as Record<string, unknown> : undefined;
  const target = structured ? structured.target : runtime;
  const agent = (cfg.providers as { agent?: unknown } | undefined)?.agent;
  const selected = typeof agent === "string" && tokens.has(agent);
  const chosen = typeof target === "string" && tokens.has(target);
  if (!selected && !chosen) return { ok: true, value: raw };
  if ((selected && target !== undefined && !chosen) || (chosen &&
      (agent === "flue" || agent === "@ever-zero/plugin-runtime-flue" || agent === "ever-plugin-runtime-flue"))) {
    return { ok: false, error: "Select one service runtime in ever.yml." };
  }
  if (structured?.eve !== undefined && cfg.eve !== undefined) {
    return { ok: false, error: "Declare one provider options block, either eve or runtime.eve." };
  }
  const options = cfg.eve === undefined ? structured?.eve : cfg.eve;
  if (options !== undefined && (!options || typeof options !== "object" || Array.isArray(options))) {
    return { ok: false, error: "Service runtime options must be an object." };
  }
  if (!structured) return { ok: true, value: { ...cfg, runtime: "eve" } };
  const normalized = { ...structured };
  delete normalized.eve;
  return { ok: true, value: { ...cfg, runtime: { ...normalized, target: "eve" } } };
}
