/**
 * @ever-zero/llms-txt — coverage closure.
 *
 * Drives previously-uncovered REAL paths to genuine observable behavior:
 *   - local-data-repo.ts: a `.json` site config using ONLY the flat `name`/`tagline` keys (the LAST
 *     `??` fallback arms of siteFromDoc), and a `.json` RECORD inside a declared collection (the
 *     `ext === '.json'` parse branch of readItems) — all read from a REAL fs repo.
 *   - contribution.ts: the malformed-request-URL catch in the built fetch handler → 404 (never throws);
 *     and `schemaDerivedContentSource.load` (the schema-only fallback source).
 */

import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { localDataRepoContentSource } from '../src/local-data-repo.js';
import { buildLlmsTxtHandler, schemaDerivedContentSource } from '../src/contribution.js';
import { careersDefinition } from './fixtures.js';

let root: string;

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'ever-llms-cov-'));
  // A JSON site config using ONLY the flat `name`/`tagline` keys → the LAST fallback arms of the
  // title chain (`getString(doc, 'name')`) and the description chain (`getString(doc, 'tagline')`).
  await fs.writeFile(
    path.join(root, 'site.json'),
    JSON.stringify({ name: 'Flat Co', tagline: 'A flat-keyed site.' }),
    'utf8',
  );
  // A JSON RECORD inside the declared `jobs` collection → readItems' `ext === '.json'` parse branch.
  const jobs = path.join(root, 'jobs');
  await fs.mkdir(jobs, { recursive: true });
  await fs.writeFile(
    path.join(jobs, 'engineer.json'),
    JSON.stringify({ title: 'Engineer', slug: 'engineer' }),
    'utf8',
  );
});

afterAll(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('local-data-repo — JSON site config (flat name/tagline) + a JSON collection record', () => {
  it('reads site meta from a .json doc via the flat name/tagline fallback arms', async () => {
    const repo = await localDataRepoContentSource({ root }).load(careersDefinition);
    expect(repo.site?.title).toBe('Flat Co');
    expect(repo.site?.description).toBe('A flat-keyed site.');
  });

  it("parses a .json record inside a collection (the ext === '.json' branch)", async () => {
    const repo = await localDataRepoContentSource({ root }).load(careersDefinition);
    const eng = repo.sources.find((s) => s.title === 'Engineer');
    expect(eng).toBeDefined();
    expect(eng?.route).toContain('engineer');
  });
});

describe('contribution — schema-only fallback source + malformed-URL 404', () => {
  it('schemaDerivedContentSource.load derives content from the schema alone', async () => {
    const content = await schemaDerivedContentSource.load(careersDefinition);
    expect(Array.isArray(content.sources)).toBe(true);
    expect(content.sources.length).toBeGreaterThan(0);
  });

  it('buildLlmsTxtHandler returns 404 when the request URL is unparseable (never throws)', async () => {
    const handler = buildLlmsTxtHandler(careersDefinition, undefined, { localDataRepo: { root } });
    // A Request-like with an unparseable url → the `new URL()` catch arm → a deterministic 404.
    const res = await handler({ url: 'http://%', method: 'GET', headers: new Headers() } as unknown as Request);
    expect(res.status).toBe(404);
  });
});
