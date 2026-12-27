/**
 * @ever-zero/source-core — media asset placement (FR-014).
 *
 * On import, each media asset is EITHER fetched into the data repo as a plain `asset` file, OR
 * referenced from a configured object store — the choice is EXPLICIT per `ImportOptions.assets`, never
 * implicit (FR-014). This is the single home of that decision so the importer and `@ever-zero/source-s3`
 * share one rule.
 */

import type { ImportOptions } from './contract.js';
import type { PlannedFile, SourceAsset } from './importer.js';

export type AssetPlacement = ImportOptions['assets'];

/** The outcome of placing one asset: an emitted repo file, OR an external object-store reference. */
export type PlacedAsset =
  | { readonly kind: 'file'; readonly file: PlannedFile }
  | { readonly kind: 'reference'; readonly ref: string };

/** Build the object-store reference URL for an asset (no trailing-slash duplication). */
export function objectStoreRef(objectStore: string, filename: string): string {
  return `${objectStore.replace(/\/+$/, '')}/${filename}`;
}

/**
 * Place one asset under `collection/assets/` per the explicit `placement` choice (FR-014):
 *   - `'fetch-into-repo'` → an `asset` `PlannedFile` (bytes fetched into the repo)
 *   - `{ objectStore }`   → a `reference` to `<objectStore>/<filename>` (NOT written into the repo)
 */
export function placeAsset(collection: string, asset: SourceAsset, placement: AssetPlacement): PlacedAsset {
  if (placement === 'fetch-into-repo') {
    const path = [collection.replace(/\/+$/, ''), 'assets', asset.filename].join('/');
    return { kind: 'file', file: { path, kind: 'asset', bytes: asset.bytes ?? new Uint8Array() } };
  }
  return { kind: 'reference', ref: objectStoreRef(placement.objectStore, asset.filename) };
}
