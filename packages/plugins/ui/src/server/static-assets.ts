/**
 * Static asset serving for the browser client bundle (Phase 4.5).
 *
 * The Solid client bundle + its tailwind CSS are built (at package build time) into `dist/client/`
 * and shipped as static files. This module reads them from disk and maps an asset path under the
 * `/_ever/` prefix to a `{ body, contentType }` response. The server (`serve.ts`) token-gates these
 * routes exactly like the HTML, so a browser must carry the session token to fetch them.
 *
 * Reads are cached after the first hit (the bundle is immutable for a server lifetime). A missing
 * file (e.g. the package was not built) yields `null`, which the server turns into a 404 rather than
 * crashing — the inert HTML still renders, only hydration is unavailable.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The URL prefix every client asset is served under (token-gated). */
export const CLIENT_ASSET_PREFIX = '/_ever/';

/** The built client bundle directory: `<package>/dist/client`. */
const CLIENT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'dist', 'client');

/** Extension → content type for the handful of assets the bundle ships. */
const CONTENT_TYPES: Readonly<Record<string, string>> = Object.freeze({
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
});

/** A resolved static asset: its bytes (as a UTF-8 string for text types) + content type. */
export interface StaticAsset {
  readonly body: string;
  readonly contentType: string;
}

/** Only the leaf file names the bundle is allowed to serve — prevents any path traversal. */
const ALLOWED_FILES = new Set(['client.js', 'client.css', 'client.js.map', 'client.css.map']);

const cache = new Map<string, StaticAsset | null>();

/** The extension (including the dot) of a file name, lowercased; '' when none. */
function extOf(name: string): string {
  const dot = name.lastIndexOf('.');
  // `extOf` is only ever called on an ALLOW-LISTED leaf name (client.{js,css}{,.map}) — every one of
  // which contains a dot — so the no-dot (`dot < 0` → '') arm is unreachable defense-in-depth.
  /* v8 ignore next */
  return dot < 0 ? '' : name.slice(dot).toLowerCase();
}

/**
 * Resolve a request pathname (e.g. `/_ever/client.js`) to a {@link StaticAsset}, or `null` when the
 * path is not a client asset, is not in the allow-list, or the file is missing on disk. The token is
 * NOT checked here — the server enforces it before calling this.
 */
export function readClientAsset(pathname: string): StaticAsset | null {
  if (!pathname.startsWith(CLIENT_ASSET_PREFIX)) return null;
  const name = pathname.slice(CLIENT_ASSET_PREFIX.length);
  // Reject any nested path / traversal; only flat, allow-listed leaf names are served.
  if (name.includes('/') || name.includes('\\') || !ALLOWED_FILES.has(name)) return null;
  if (cache.has(name)) return cache.get(name) ?? null;

  const contentType = CONTENT_TYPES[extOf(name)];
  // Every allow-listed file (client.{js,css}{,.map}) has a known content type, so this arm is
  // defense-in-depth — unreachable for any name that passed the ALLOWED_FILES gate above.
  /* v8 ignore next 4 */
  if (!contentType) {
    cache.set(name, null);
    return null;
  }
  try {
    const body = readFileSync(join(CLIENT_DIR, name), 'utf8');
    const asset: StaticAsset = { body, contentType };
    cache.set(name, asset);
    return asset;
  } catch {
    cache.set(name, null);
    return null;
  }
}
