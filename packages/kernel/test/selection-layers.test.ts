/**
 * SELECTION_LAYERS registry (053-plugin-management T013; census GAP 5/GAP 8).
 *
 * Pins:
 *  - the registry enumerates the REAL selection layers with the correct kind
 *    (provider single-winner vs extensions accumulate vs the always-on layout/compliance keys);
 *  - the layer keys agree with the per-feature bridge constants (never drift);
 *  - the five cosmetic-mirror `@ever-zero/plugin` token ids are NOT a key source: no key is derived
 *    from a mirror id, and (runtime/channel) the refId is the REAL `@ever-zero/core:*` token.
 */

import { describe, expect, it } from 'vitest';
import {
  COSMETIC_MIRROR_TOKEN_IDS,
  GOVERNANCE_SELECTION_LAYER,
  MATERIALIZE_SELECTION_LAYER,
  RUNTIME_SELECTION_LAYER,
  SECRETS_SELECTION_LAYER,
  SELECTION_LAYERS,
  isCosmeticMirrorTokenId,
  selectionLayerByKey,
  selectionLayerByRefId,
} from '../src/index.js';

describe('SELECTION_LAYERS (053 T013)', () => {
  it('enumerates the real layers with the correct kind', () => {
    const byKey = new Map(SELECTION_LAYERS.map((l) => [l.key, l]));
    // provider layers (one wins per ref, §32)
    for (const key of ['git', 'agent', 'runtime', 'materialize', 'channel', 'deploy', 'secrets']) {
      expect(byKey.get(key)?.kind, key).toBe('provider');
    }
    // the accumulating contribution gate
    expect(byKey.get('extensions')?.kind).toBe('extension');
    // always-on engines: reserved keys, never winner-take-all sockets
    expect(byKey.get('layout')?.kind).toBe('always-on');
    expect(byKey.get('compliance')?.kind).toBe('always-on');
  });

  it('keys agree with the per-feature bridge constants (no drift)', () => {
    expect(selectionLayerByKey(RUNTIME_SELECTION_LAYER)?.key).toBe('runtime');
    expect(selectionLayerByKey(MATERIALIZE_SELECTION_LAYER)?.key).toBe('materialize');
    expect(selectionLayerByKey(SECRETS_SELECTION_LAYER)?.key).toBe('secrets');
    expect(selectionLayerByKey(GOVERNANCE_SELECTION_LAYER)?.key).toBe('compliance');
  });

  it('never derives a key from a cosmetic-mirror token id (GAP 8)', () => {
    expect(COSMETIC_MIRROR_TOKEN_IDS).toEqual([
      'ever.runtime',
      'ever.layout',
      'ever.governance',
      'ever.materialize',
      'ever.channel',
    ]);
    // The runtime/channel layers resolve the REAL @ever-zero/core tokens, not their mirrors.
    expect(selectionLayerByKey('runtime')?.refId).toBe('@ever-zero/core:agent-runtime');
    expect(selectionLayerByKey('channel')?.refId).toBe('@ever-zero/core:channel-provider');
    // A mirror id looks up NO provider layer for runtime/layout/governance/channel; the sole
    // exception is `ever.materialize`, which the kernel genuinely resolves (resolve-materialize.ts)
    // — and even there the KEY comes from the registry entry, never from the token id string.
    expect(selectionLayerByRefId('ever.runtime')).toBeUndefined();
    expect(selectionLayerByRefId('ever.channel')).toBeUndefined();
    expect(isCosmeticMirrorTokenId('ever.runtime')).toBe(true);
    expect(isCosmeticMirrorTokenId('ever.git')).toBe(false);
    // Every mirror id is flagged, so a host can guard against string-deriving a key from one.
    for (const id of COSMETIC_MIRROR_TOKEN_IDS) expect(isCosmeticMirrorTokenId(id)).toBe(true);
  });
});
