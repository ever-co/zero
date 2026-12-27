/**
 * @ever-zero/catalog — public barrel coverage (src/index.ts) + the InvalidSkillManifestError constructor.
 *
 * The existing suites import the sub-modules directly, so the package's PUBLIC entry barrel
 * (src/index.ts) — its `VERSION` constant + re-export surface — was never evaluated, and
 * `InvalidSkillManifestError` (install.ts) was never constructed. This imports the barrel exactly as a
 * consumer does and asserts the surface + builds the error so its message/fields are pinned.
 */
import { describe, it, expect } from 'vitest';
import * as catalog from '../src/index.js';
import { InvalidSkillManifestError, VERSION } from '../src/index.js';

describe('@ever-zero/catalog public barrel (src/index.ts)', () => {
  it('exposes the VERSION marker and the curated lookup/install surface', () => {
    expect(VERSION).toBe('0.0.0');
    // Skills catalog surface.
    for (const name of ['listSkills', 'findSkill', 'rankSkills', 'recommendSkills', 'skillsCatalog']) {
      expect(catalog[name as keyof typeof catalog]).toBeDefined();
    }
    // Extension catalog surface.
    for (const name of ['listExtensionRows', 'findExtensionRow', 'extensionCatalog']) {
      expect(catalog[name as keyof typeof catalog]).toBeDefined();
    }
    // Package-name resolution + install surface.
    for (const name of ['resolveCatalogPackage', 'installSkill', 'planSkillInstall', 'isCatalogSkill']) {
      expect(catalog[name as keyof typeof catalog]).toBeDefined();
    }
  });
});

describe('InvalidSkillManifestError (install.ts)', () => {
  it('builds a named error carrying the skill name + the validation issues', () => {
    const err = new InvalidSkillManifestError('bad-skill', ['name too long', 'description empty']);
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('InvalidSkillManifestError');
    expect(err.skillName).toBe('bad-skill');
    expect(err.issues).toEqual(['name too long', 'description empty']);
    expect(err.message).toContain('bad-skill');
    expect(err.message).toContain('name too long; description empty');
  });
});
