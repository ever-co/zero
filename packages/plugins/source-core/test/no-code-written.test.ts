/**
 * T021 — an import produces ONLY `ImportedFile.kind` of markdown/yaml/json/asset; NO `.ts`/`.tsx`/code
 * file is ever emitted (FR-013, FR-022, NFR-005, Principle 1, AC-9). The data repo carries FACTS only.
 */
import { describe, expect, it } from 'vitest';

import { assertFactPath, CodeFileRejectedError, planImport, type SourceEntry } from '../src/index.js';

// A fixture CMS payload: prose, a record, and an asset — the shapes an external CMS import produces.
const cmsPayload: readonly SourceEntry[] = [
  { id: 'welcome', collection: 'pages', fields: { title: 'Welcome' }, body: '# Welcome\nHello.' },
  { id: 'team-acme', collection: 'orgs', fields: { name: 'Acme', size: 40 } },
  { id: 'brand', collection: 'orgs', fields: { name: 'Brand' }, recordFormat: 'json' },
  { id: 'hero', collection: 'media', fields: { alt: 'hero' }, body: 'caption', assets: [{ filename: 'hero.jpg', bytes: new Uint8Array([9]) }] },
];

const FACT_KINDS = new Set(['markdown', 'yaml', 'json', 'asset']);

describe('no code written on import (FR-013, Principle 1)', () => {
  it('every imported file is a FACT kind — never code', () => {
    const plan = planImport({ entries: cmsPayload, options: { assets: 'fetch-into-repo' } });
    expect(plan.files.length).toBeGreaterThan(0);
    for (const f of plan.files) {
      expect(FACT_KINDS.has(f.kind), `${f.path} is ${f.kind}`).toBe(true);
    }
  });

  it('no emitted path has a code extension (.ts/.tsx/.js/…) or is an ever.config.*', () => {
    const plan = planImport({ entries: cmsPayload, options: { assets: 'fetch-into-repo' } });
    for (const f of plan.files) {
      expect(/\.(ts|tsx|js|jsx|mjs|cjs|py|rb|go|rs)$/i.test(f.path), f.path).toBe(false);
      expect(/(^|\/)ever\.config\./i.test(f.path), f.path).toBe(false);
      // And the guard itself accepts every real path.
      expect(() => assertFactPath(f.path)).not.toThrow();
    }
  });

  it('assertFactPath fails CLOSED on a code-shaped path', () => {
    for (const bad of ['jobs/x.ts', 'a/b/c.tsx', 'server.js', 'run.py', 'ever.config.ts']) {
      expect(() => assertFactPath(bad), bad).toThrow(CodeFileRejectedError);
    }
  });
});
