/**
 * derive-permissions.test.ts — empty unless declared (acceptance #3, FR-006, quickstart §4).
 */
import { describe, expect, it } from 'vitest';
import { derivePermissions } from '../src/meta-ui/derive-permissions.js';
import { clipboardGrounding, grounding } from './fixtures/index.js';

describe('derivePermissions — least authority', () => {
  it('is empty when the component declares no capability (acceptance #3, FR-006)', () => {
    expect(derivePermissions(grounding)).toEqual([]);
  });

  it('contains a permission only when declared (FR-006)', () => {
    expect(derivePermissions(clipboardGrounding)).toEqual(['clipboard-write']);
  });

  it('drops unknown/invalid capabilities (least authority, never widens)', () => {
    const result = derivePermissions({
      ...grounding,
      // @ts-expect-error — an unknown capability must be ignored, not widened to
      declaredPermissions: ['bluetooth', 'clipboard-write'],
    });
    expect(result).toEqual(['clipboard-write']);
  });
});
