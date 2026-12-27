/**
 * The single ProtocolContribution + its Fetch handler — the day-0 served surface.
 *
 * Acceptance Scenario 4 (spec §"Acceptance Scenarios"): "Given the llms.txt plugin enabled, When a
 * crawler or reading agent requests /llms.txt and /llms-full.txt, Then Ever Zero serves a generated index
 * of the site's content derived from the repo content."
 *
 * The only external/IO seam — the RepoContentSource — is FAKED (no network, no fs, no real provider).
 */

import { describe, expect, it, vi } from 'vitest';
import {
  llmsTxtContribution,
  buildLlmsTxtHandler,
  deriveRepoContentFromSchema,
  LLMS_TXT_PATH,
  LLMS_FULL_TXT_PATH,
  LLMS_TXT_PATHS,
} from '../src/contribution.js';
import { careersDefinition, authoredRepo, fakeContentSource } from './fixtures.js';

const ORIGIN = 'https://acme.example';
const get = (path: string, init?: RequestInit) =>
  new Request(`${ORIGIN}${path}`, init);

describe('the ProtocolContribution (contracts/llms-txt.surface.md)', () => {
  it('mounts /llms.txt with read-only capability and least-privilege fs needs (FR-016, NFR-009)', () => {
    const c = llmsTxtContribution();
    expect(c.path).toBe('/llms.txt');
    expect(c.capabilities).toEqual(['read']);
    expect(c.needs).toEqual({ fs: ['./'] });
    expect(c.needs?.network).toBeUndefined();
    expect(c.needs?.secrets).toBeUndefined();
  });

  it('owns BOTH stable paths as one contribution (FR-017 conflict surface input)', () => {
    expect(LLMS_TXT_PATHS).toEqual([LLMS_TXT_PATH, LLMS_FULL_TXT_PATH]);
    expect([...LLMS_TXT_PATHS]).toEqual(['/llms.txt', '/llms-full.txt']);
  });

  it('build(dataSchema) produces a Fetch handler from the one data definition (FR-002)', () => {
    const handler = llmsTxtContribution().build(careersDefinition);
    expect(typeof handler).toBe('function');
  });
});

describe('Acceptance Scenario 4 — serving the generated index', () => {
  it('GET /llms.txt serves the generated concise index as crawlable plain text (FR-006, NFR-006)', async () => {
    const handler = buildLlmsTxtHandler(careersDefinition, fakeContentSource(authoredRepo()));
    const res = await handler(get(LLMS_TXT_PATH));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    const body = await res.text();
    expect(body).toContain('# Acme Robotics');
    expect(body).toContain('- [Jobs](/jobs): open roles at Acme');
  });

  it('GET /llms-full.txt serves the expanded index with bodies inlined (FR-012)', async () => {
    const handler = buildLlmsTxtHandler(careersDefinition, fakeContentSource(authoredRepo()));
    const res = await handler(get(LLMS_FULL_TXT_PATH));
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('## [Robotics Engineer](/jobs/robotics-engineer)');
    expect(body).toContain('Design control systems.');
  });

  it('reads facts through the injected RepoContentSource seam (no network / no fs)', async () => {
    const source = fakeContentSource(authoredRepo());
    const handler = buildLlmsTxtHandler(careersDefinition, source);
    await handler(get(LLMS_TXT_PATH));
    // The handler resolved content via the seam, passing the resolved data definition through.
    expect(source.loads).toEqual([careersDefinition]);
  });

  it('day-0 default (no source injected) derives a grounded index from the schema alone', async () => {
    // No RepoContentSource → the contribution derives content from the data definition only.
    const handler = buildLlmsTxtHandler(careersDefinition);
    const res = await handler(get(LLMS_TXT_PATH));
    const body = await res.text();
    // Every declared collection still appears, title-cased + conventional route (FR-001/FR-006).
    expect(body).toContain('- [Jobs](/jobs)');
    expect(body).toContain('- [About](/about)');
  });
});

describe('handler routing + method contract', () => {
  it('returns 404 for any other path under the contribution', async () => {
    const handler = buildLlmsTxtHandler(careersDefinition, fakeContentSource(authoredRepo()));
    const res = await handler(get('/not-llms'));
    expect(res.status).toBe(404);
  });

  it('returns 405 with an Allow header for a non-GET/HEAD method', async () => {
    const handler = buildLlmsTxtHandler(careersDefinition, fakeContentSource(authoredRepo()));
    const res = await handler(get(LLMS_TXT_PATH, { method: 'POST' }));
    expect(res.status).toBe(405);
    expect(res.headers.get('allow')).toBe('GET, HEAD');
  });

  it('serves HEAD with no body but the crawlable content type', async () => {
    const handler = buildLlmsTxtHandler(careersDefinition, fakeContentSource(authoredRepo()));
    const res = await handler(get(LLMS_TXT_PATH, { method: 'HEAD' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(await res.text()).toBe('');
  });

  it('sanitizes inbound on every request (defense-in-depth, FR-014) — the guard is invoked', async () => {
    const guardMod = await import('../src/projection.js');
    const spy = vi.spyOn(guardMod.provenanceGuard, 'sanitizeInbound');
    const handler = buildLlmsTxtHandler(careersDefinition, fakeContentSource(authoredRepo()));
    await handler(get(LLMS_TXT_PATH));
    expect(spy).toHaveBeenCalledOnce();
    spy.mockRestore();
  });

  it('awaits an async RepoContentSource (provider-backed loader returns a Promise)', async () => {
    const repo = authoredRepo();
    const asyncSource = { load: vi.fn().mockResolvedValue(repo) };
    const handler = buildLlmsTxtHandler(careersDefinition, asyncSource);
    const res = await handler(get(LLMS_TXT_PATH));
    expect(res.status).toBe(200);
    expect(asyncSource.load).toHaveBeenCalledWith(careersDefinition);
  });
});

describe('deriveRepoContentFromSchema — the day-0 schema-derived content', () => {
  it('produces one collection source per declared collection with conventional routes', () => {
    const repo = deriveRepoContentFromSchema(careersDefinition);
    expect(repo.sources.map((s) => s.route)).toEqual(['/jobs', '/about']);
    expect(repo.sources.every((s) => s.kind === 'collection')).toBe(true);
    expect(repo.sources.map((s) => s.title)).toEqual(['Jobs', 'About']);
    expect(repo.dataSchema).toBe(careersDefinition);
  });
});
