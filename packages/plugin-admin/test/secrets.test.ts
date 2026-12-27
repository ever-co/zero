/**
 * secretDescriptorsFor (053 T006; FR-019, NFR-002; invariant I7 — NAMES only, never a value).
 */

import { describe, expect, it } from 'vitest';
import { secretDescriptorsFor } from '../src/index.js';

describe('secretDescriptorsFor (053 FR-019)', () => {
  it('returns authored descriptors verbatim, plus name-only fallbacks for uncovered names', () => {
    const descriptors = secretDescriptorsFor({
      needs: { secrets: ['CF_API_TOKEN', 'CF_ZONE_ANALYTICS_TOKEN'] },
      secretDescriptors: [
        {
          name: 'CF_ZONE_ANALYTICS_TOKEN',
          label: 'Zone analytics token',
          required: false,
          help: 'optional analytics leg',
        },
      ],
    });
    expect(descriptors[0]).toEqual({
      name: 'CF_ZONE_ANALYTICS_TOKEN',
      label: 'Zone analytics token',
      required: false,
      help: 'optional analytics leg',
    });
    // The uncovered base need degrades to a minimal name-only descriptor (NFR-011).
    expect(descriptors[1]).toEqual({ name: 'CF_API_TOKEN' });
  });

  it('groups a per-leg secret under its leg and marks it optional (publish-only, FR-021)', () => {
    const descriptors = secretDescriptorsFor({
      needs: { publish: { secrets: ['GITHUB_TOKEN'] } },
    });
    expect(descriptors).toEqual([
      { name: 'GITHUB_TOKEN', group: 'publish', optional: true, required: false },
    ]);
  });

  it('never carries a value field of any kind (invariant I7)', () => {
    const descriptors = secretDescriptorsFor({ needs: { secrets: ['API_KEY'] } });
    for (const d of descriptors) {
      expect(Object.keys(d).every((k) => !/value|secret[^s]|token$/i.test(k) || k === 'name')).toBe(true);
      expect(Object.keys(d)).not.toContain('value');
    }
  });
});
