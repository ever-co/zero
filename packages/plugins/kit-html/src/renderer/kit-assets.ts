/**
 * KitAssets — optional kit-layer inputs that theme/enrich the kit (FR-016, §58.1).
 *
 * Feature 004-render-ir. Versioned with the kit; the data repo stays code-free. `effects.js` runs
 * SANDBOXED with no ambient authority — it is gated by the policy gate (origin
 * "kit-escape-hatch", see ../policy) and is NEVER inlined as an executing `<script>` on the inert
 * default path. The HTML renderer consumes `theme` + `styles` + `snippets`; `effects` are surfaced
 * as hydration hooks only.
 */

/** Optional kit assets that theme/enrich a render (FR-016). All fields opt-in. */
export interface KitAssets {
  /** theme.json design tokens. */
  readonly theme?: Record<string, unknown>;
  /** styles.css + component-scoped *.css (e.g. Hero.css). Inlined as <style> on the inert path. */
  readonly styles?: readonly string[];
  /** effects.js — runs sandboxed, no ambient authority; gated before any execution. */
  readonly effects?: readonly string[];
  /** Markup snippets keyed by name (e.g. "JobsBoard.html"). */
  readonly snippets?: Record<string, string>;
}

/** Versioned identity of a kit = hash(catalog + assets); a cache key (NFR-006). */
export interface KitVersion {
  readonly hash: string;
  readonly catalogVersion: string;
}

/**
 * Stable, dependency-free hash of a kit's catalog version + asset surface (NFR-006, R6).
 * Deterministic FNV-1a over a canonical JSON of the inputs — changes iff the catalog or assets do.
 */
export function kitVersion(catalogVersion: string, assets?: KitAssets): KitVersion {
  const canonical = JSON.stringify({
    catalogVersion,
    theme: assets?.theme ?? null,
    styles: assets?.styles ?? null,
    effects: assets?.effects ?? null,
    snippets: assets?.snippets ?? null,
  });
  return { hash: fnv1a(canonical), catalogVersion };
}

/** 32-bit FNV-1a, hex-encoded. Small, deterministic, dependency-free. */
function fnv1a(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}
