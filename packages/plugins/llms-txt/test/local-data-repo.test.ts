/**
 * @ever-zero/llms-txt — the creds-free DEFAULT content source builds the index from REAL facts read from a
 * local data repo (no network, no credential, no model). These tests write actual fact files to an OS
 * temp dir — site meta + a per-item record + a standalone page, the SAME shape `hello-ever/data`
 * ships — and assert the served `/llms.txt` + `/llms-full.txt` reflect those grounded facts (FR-006,
 * FR-012, FR-014). The data-repo read is REAL fs.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { localDataRepoContentSource } from '../src/local-data-repo.js';
import { parseYamlDoc, splitFrontmatter, getString } from '../src/facts.js';
import { buildLlmsTxtHandler, LLMS_TXT_PATH, LLMS_FULL_TXT_PATH } from '../src/contribution.js';
import { careersDefinition } from './fixtures.js';

const ORIGIN = 'https://acme.example';
const get = (root: string, p: string) =>
  buildLlmsTxtHandler(careersDefinition, undefined, { localDataRepo: { root } })(
    new Request(`${ORIGIN}${p}`),
  );

let root: string;

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'ever-llms-data-'));
  // Site meta (the hello-ever nested `site:` convention).
  await fs.writeFile(
    path.join(root, 'home.yml'),
    'site:\n  name: Acme Robotics\n  tagline: We build warehouse robots.\n',
    'utf8',
  );
  // A per-item job record under the declared `jobs` collection.
  const jobsDir = path.join(root, 'jobs');
  await fs.mkdir(jobsDir, { recursive: true });
  await fs.writeFile(
    path.join(jobsDir, 'robotics-engineer.md'),
    '---\ntitle: Robotics Engineer\nslug: robotics-engineer\n---\nDesign control systems.\n',
    'utf8',
  );
  // A standalone page (a distinct route from the declared collections).
  const pagesDir = path.join(root, 'pages');
  await fs.mkdir(pagesDir, { recursive: true });
  await fs.writeFile(
    path.join(pagesDir, 'handbook.md'),
    '---\ntitle: Employee Handbook\nslug: handbook\n---\nWe value safety.\n',
    'utf8',
  );
});

afterAll(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('facts parser — nested YAML + frontmatter', () => {
  it('parses a one-level-nested site block', () => {
    const doc = parseYamlDoc('site:\n  name: Acme\n  tagline: Robots.\n');
    expect(getString(doc, 'site.name')).toBe('Acme');
    expect(getString(doc, 'site.tagline')).toBe('Robots.');
  });

  it('splits Markdown frontmatter from the body', () => {
    const { frontmatter, body } = splitFrontmatter('---\ntitle: Hi\n---\nProse.\n');
    expect(getString(frontmatter, 'title')).toBe('Hi');
    expect(body).toBe('Prose.');
  });
});

describe('localDataRepoContentSource — REAL repo content from fs (§5, FR-014)', () => {
  it('reads site meta from home.yml (nested site.name + site.tagline)', async () => {
    const repo = await localDataRepoContentSource({ root }).load(careersDefinition);
    expect(repo.site).toEqual({ title: 'Acme Robotics', description: 'We build warehouse robots.' });
  });

  it('emits a collection landing entry per declared collection + the on-disk item + the page', async () => {
    const repo = await localDataRepoContentSource({ root }).load(careersDefinition);
    const byRoute = new Map(repo.sources.map((s) => [s.route, s]));
    // Every declared collection has a landing entry (FR-006).
    expect(byRoute.get('/jobs')?.kind).toBe('collection');
    expect(byRoute.get('/about')?.kind).toBe('collection');
    // The on-disk job item is read as a grounded item with its Markdown body.
    const item = byRoute.get('/jobs/robotics-engineer');
    expect(item?.kind).toBe('item');
    expect(item?.title).toBe('Robotics Engineer');
    expect(item?.markdown).toBe('Design control systems.');
    // The standalone page is read as a grounded page with its body.
    const page = byRoute.get('/handbook');
    expect(page?.kind).toBe('page');
    expect(page?.title).toBe('Employee Handbook');
    expect(page?.markdown).toBe('We value safety.');
  });

  it('falls back to the schema-derived day-0 content when the repo dir is absent', async () => {
    const repo = await localDataRepoContentSource({
      root: path.join(root, 'missing'),
    }).load(careersDefinition);
    // Every declared collection still appears, title-cased + conventional route (FR-001/FR-006).
    expect(repo.sources.map((s) => s.route).sort()).toEqual(['/about', '/jobs']);
    expect(repo.sources.every((s) => s.kind === 'collection')).toBe(true);
  });
});

describe('buildLlmsTxtHandler default source — serves REAL grounded indexes out of the box', () => {
  it('GET /llms.txt heads with the repo site title + lists the declared collections', async () => {
    const res = await get(root, LLMS_TXT_PATH);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('# Acme Robotics');
    expect(body).toContain('- [Jobs](/jobs)');
    expect(body).toContain('- [About](/about)');
  });

  it('GET /llms-full.txt inlines the grounded item body read from the data repo (FR-012)', async () => {
    const res = await get(root, LLMS_FULL_TXT_PATH);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('## [Robotics Engineer](/jobs/robotics-engineer)');
    expect(body).toContain('Design control systems.');
  });

  it('with NO repo present the default still serves a grounded schema-derived index (fail-safe)', async () => {
    const res = await get(path.join(root, 'missing'), LLMS_TXT_PATH);
    expect(res.status).toBe(200);
    const body = await res.text();
    // The handler still serves every declared collection (grounded, schema-derived).
    expect(body).toContain('- [Jobs](/jobs)');
    expect(body).toContain('- [About](/about)');
  });
});
