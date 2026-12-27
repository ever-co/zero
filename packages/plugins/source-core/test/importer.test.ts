/**
 * T020 — the importer writes prose as Markdown+front-matter, records as YAML/JSON, rewrites entry
 * references to inter-file `[[links]]`, honors the explicit asset choice, and returns
 * `ImportResult { files, links }` (FR-013, FR-014, AC-9, §24.3).
 */
import { describe, expect, it } from 'vitest';
import { parse as yamlParse } from 'yaml';

import { planImport, toImportResult, type ImportInput, type SourceEntry } from '../src/index.js';

const prose: SourceEntry = {
  id: 'backend-engineer',
  collection: 'jobs',
  fields: { title: 'Backend Engineer', team: 'Platform', salary: { min: 70000, currency: 'EUR' } },
  body: 'We build the platform. See [[design-lead]] for the sibling role.',
  refs: ['design-lead'],
};
const sibling: SourceEntry = {
  id: 'design-lead',
  collection: 'jobs',
  fields: { title: 'Design Lead', team: 'Design' },
  body: 'You lead design.',
};

describe('planImport — facts-only serialization', () => {
  it('writes prose as Markdown with a YAML front-matter block + the body', () => {
    const plan = planImport({ entries: [prose, sibling], options: { assets: 'fetch-into-repo' } });
    const md = plan.files.find((f) => f.path === 'jobs/backend-engineer.md');
    expect(md).toBeDefined();
    expect(md!.kind).toBe('markdown');
    // Front-matter opens the file; the fields round-trip through YAML.
    expect(md!.text!.startsWith('---\n')).toBe(true);
    const fm = md!.text!.split('\n---\n')[0]!.replace(/^---\n/, '');
    expect(yamlParse(fm)).toEqual({ title: 'Backend Engineer', team: 'Platform', salary: { min: 70000, currency: 'EUR' } });
    expect(md!.text).toContain('We build the platform.');
  });

  it('rewrites `[[id]]` body tokens + explicit refs to inter-file `[[toPath]]` links', () => {
    const plan = planImport({ entries: [prose, sibling], options: { assets: 'fetch-into-repo' } });
    const md = plan.files.find((f) => f.path === 'jobs/backend-engineer.md')!;
    // The `[[design-lead]]` token became the resolved path.
    expect(md.text).toContain('[[jobs/design-lead.md]]');
    expect(md.text).not.toContain('[[design-lead]]');
    // The link is recorded [fromPath, toPath] (both the body token AND the explicit ref).
    expect(plan.links).toContainEqual(['jobs/backend-engineer.md', 'jobs/design-lead.md']);
  });

  it('leaves an unresolved `[[id]]` token verbatim (never invents a target)', () => {
    const plan = planImport({
      entries: [{ id: 'x', collection: 'c', fields: {}, body: 'see [[ghost]]' }],
      options: { assets: 'fetch-into-repo' },
    });
    expect(plan.files[0]!.text).toContain('[[ghost]]');
    expect(plan.links).toEqual([]);
  });

  it('writes a record (no body) as YAML by default and JSON when asked', () => {
    const plan = planImport({
      entries: [
        { id: 'r1', collection: 'data', fields: { a: 1, b: ['x', 'y'] } },
        { id: 'r2', collection: 'data', fields: { a: 2 }, recordFormat: 'json' },
      ],
      options: { assets: 'fetch-into-repo' },
    });
    const yaml = plan.files.find((f) => f.path === 'data/r1.yaml')!;
    expect(yaml.kind).toBe('yaml');
    expect(yamlParse(yaml.text!)).toEqual({ a: 1, b: ['x', 'y'] });
    const json = plan.files.find((f) => f.path === 'data/r2.json')!;
    expect(json.kind).toBe('json');
    expect(JSON.parse(json.text!)).toEqual({ a: 2 });
  });

  it('fetch-into-repo emits an asset file; an object store is referenced, never written (FR-014)', () => {
    const withAsset: SourceEntry = {
      id: 'post',
      collection: 'blog',
      fields: { title: 'Hi' },
      body: 'hello',
      assets: [{ filename: 'hero.png', bytes: new Uint8Array([1, 2, 3]) }],
    };
    const fetched = planImport({ entries: [withAsset], options: { assets: 'fetch-into-repo' } });
    const asset = fetched.files.find((f) => f.kind === 'asset');
    expect(asset).toBeDefined();
    expect(asset!.path).toBe('blog/assets/hero.png');
    expect(asset!.bytes).toEqual(new Uint8Array([1, 2, 3]));

    const referenced = planImport({ entries: [withAsset], options: { assets: { objectStore: 'https://cdn.example.com/media' } } });
    expect(referenced.files.some((f) => f.kind === 'asset')).toBe(false);
    expect(referenced.links).toContainEqual(['blog/post.md', 'https://cdn.example.com/media/hero.png']);
  });

  it('toImportResult exposes the metadata view: only {path,kind} + links', () => {
    const plan = planImport({ entries: [prose, sibling], options: { assets: 'fetch-into-repo' } });
    const result = toImportResult(plan);
    expect(result.files.every((f) => 'path' in f && 'kind' in f && !('text' in f) && !('bytes' in f))).toBe(true);
    expect(result.files.map((f) => f.kind).every((k) => ['markdown', 'yaml', 'json', 'asset'].includes(k))).toBe(true);
    expect(result.links).toEqual(plan.links);
  });

  it('is deterministic — the same input yields byte-identical files + links', () => {
    const input: ImportInput = { entries: [prose, sibling], options: { assets: 'fetch-into-repo' } };
    expect(planImport(input)).toEqual(planImport(input));
  });
});
