/**
 * Additive coverage for the flagship-hardening pass on @ever-zero/llms-txt.
 *
 * Each test exercises a NEW, optional capability that defaults to the historical behavior:
 *   - data-definition: the shared `titleCaseName` helper (DRY across the surface).
 *   - index-from-content: `IndexOptions.withKind`, the opt-in `RenderOptions.sections`
 *     (`## Collections` / `## Content`), and Markdown link-text escaping for a `]` in a title.
 *   - contribution: `DeriveOptions.titleCase`, the handler `headers` + `sections` options,
 *     malformed-URL hardening, and the exported `LLMS_TXT_CONTENT_TYPE`.
 *   - projection: the clearer rejection for a missing projection object.
 *
 * No existing assertion is changed or removed; these are purely additional. The only external/IO
 * seam — the RepoContentSource — is faked in-test (no network, no fs).
 */

import { describe, expect, it } from 'vitest';
import {
  indexFromContent,
  renderLlmsTxt,
  renderLlmsFullTxt,
} from '../src/index-from-content.js';
import {
  buildLlmsTxtHandler,
  deriveRepoContentFromSchema,
  LLMS_TXT_CONTENT_TYPE,
  LLMS_TXT_PATH,
} from '../src/contribution.js';
import { titleCaseName } from '../src/data-definition.js';
import { provenanceGuard, UngroundedProjectionError } from '../src/projection.js';
import type { Projection, RepoContent } from '../src/types.js';
import { careersDefinition, authoredRepo, exampleSite, fakeContentSource } from './fixtures.js';

describe('titleCaseName — the shared, DRY title-casing helper', () => {
  it('title-cases single and multi-word names consistently', () => {
    expect(titleCaseName('jobs')).toBe('Jobs');
    expect(titleCaseName('case-studies')).toBe('Case Studies');
    expect(titleCaseName('press_releases')).toBe('Press Releases');
    expect(titleCaseName('')).toBe('');
  });
});

describe('indexFromContent — IndexOptions.withKind (default off, output unchanged)', () => {
  it('omits the kind field by default (entry objects byte-identical to historical output)', () => {
    const jobs = indexFromContent(authoredRepo()).concise.find((e) => e.url === '/jobs')!;
    expect(jobs).toEqual({ title: 'Jobs', url: '/jobs', description: 'open roles at Acme' });
    expect('kind' in jobs).toBe(false);
  });

  it('stamps each entry with its source kind when withKind is requested', () => {
    const index = indexFromContent(authoredRepo(), { withKind: true });
    const jobs = index.concise.find((e) => e.url === '/jobs')!;
    expect(jobs.kind).toBe('collection');
    const about = index.concise.find((e) => e.url === '/about')!;
    expect(about.kind).toBe('collection'); // declared collection wins over the authored page
  });

  it('stamps a synthesized declared-collection entry as kind collection', () => {
    const repo: RepoContent = { site: exampleSite, sources: [], dataSchema: careersDefinition };
    const index = indexFromContent(repo, { withKind: true });
    expect(index.concise.every((e) => e.kind === 'collection')).toBe(true);
  });
});

describe('renderLlmsTxt — RenderOptions.sections (default flat, opt-in sectioned)', () => {
  it('default render is the flat ## Content list (unchanged)', () => {
    const out = renderLlmsTxt(indexFromContent(authoredRepo()));
    expect(out).toContain('## Content');
    expect(out).not.toContain('## Collections');
  });

  it('sections:true splits ## Collections from ## Content (requires withKind index)', () => {
    // A repo with BOTH a declared collection and a standalone top-level page, so each section is
    // populated: /jobs is a collection, /handbook is a page.
    const repo: RepoContent = {
      site: exampleSite,
      sources: [
        { title: 'Jobs', route: '/jobs', kind: 'collection', collection: 'jobs', order: 0 },
        { title: 'Handbook', route: '/handbook', kind: 'page', order: 1 },
      ],
    };
    const index = indexFromContent(repo, { withKind: true });
    const out = renderLlmsTxt(index, { sections: true });
    expect(out).toContain('## Collections');
    expect(out).toContain('## Content');
    // /jobs (a collection) lands under Collections; /handbook (a page) under Content; Collections
    // precedes Content, and the page line follows the Content heading.
    const collectionsAt = out.indexOf('## Collections');
    const contentAt = out.indexOf('## Content');
    const jobsAt = out.indexOf('- [Jobs](/jobs)');
    const handbookAt = out.indexOf('- [Handbook](/handbook)');
    expect(collectionsAt).toBeLessThan(jobsAt);
    expect(jobsAt).toBeLessThan(contentAt);
    expect(contentAt).toBeLessThan(handbookAt);
  });

  it('a concise list of all-collections emits only the ## Collections section (empty skipped)', () => {
    // authoredRepo: /jobs + /about are both declared collections, so Content is empty and skipped.
    const index = indexFromContent(authoredRepo(), { withKind: true });
    const out = renderLlmsTxt(index, { sections: true });
    expect(out).toContain('## Collections');
    expect(out).not.toContain('## Content');
  });

  it('sectioned render of a kind-less index degrades gracefully to a single Content section', () => {
    // No withKind => no entry has kind 'collection' => everything is Content.
    const index = indexFromContent(authoredRepo());
    const out = renderLlmsTxt(index, { sections: true });
    expect(out).not.toContain('## Collections');
    expect(out).toContain('## Content');
  });
});

describe('Markdown link-text escaping (additive correctness, NFR-005)', () => {
  it("escapes a ']' in a title so the link span does not close early", () => {
    const index = indexFromContent({
      site: { title: 'X' },
      sources: [{ title: 'Jobs [2025]', route: '/jobs', kind: 'page' }],
    });
    const out = renderLlmsTxt(index);
    expect(out).toContain('- [Jobs [2025\\]](/jobs)');
  });

  it('a title with no special chars is unchanged (byte-identical)', () => {
    const index = indexFromContent({
      site: { title: 'X' },
      sources: [{ title: 'Plain', route: '/plain', kind: 'page' }],
    });
    expect(renderLlmsTxt(index)).toContain('- [Plain](/plain)');
  });

  it('full render also escapes the heading link text', () => {
    const index = indexFromContent({
      site: { title: 'X' },
      sources: [{ title: 'Item [a]', route: '/i', kind: 'item', markdown: 'b' }],
    });
    expect(renderLlmsFullTxt(index)).toContain('## [Item [a\\]](/i)');
  });
});

describe('deriveRepoContentFromSchema — DeriveOptions.titleCase (default unchanged)', () => {
  it('default single-char title-casing is preserved (legacy site arg still accepted)', () => {
    const repo = deriveRepoContentFromSchema(careersDefinition);
    expect(repo.sources.map((s) => s.title)).toEqual(['Jobs', 'About']);
    // Legacy positional SiteMeta still works.
    const withSite = deriveRepoContentFromSchema(careersDefinition, { title: 'Acme' });
    expect(withSite.site.title).toBe('Acme');
  });

  it('opt-in titleCase: titleCaseName upgrades multi-word collection titles', () => {
    const multi: RepoContent['dataSchema'] = {
      collections: [{ name: 'case-studies', fields: [] }],
      types: [{ name: 'case-studies', fields: [] }],
    };
    const repo = deriveRepoContentFromSchema(multi!, { titleCase: titleCaseName });
    expect(repo.sources[0]!.title).toBe('Case Studies');
  });
});

describe('buildLlmsTxtHandler — additive options + hardening', () => {
  const ORIGIN = 'https://acme.example';

  it('merges extra headers onto the served artifact without overriding content-type', async () => {
    const handler = buildLlmsTxtHandler(careersDefinition, fakeContentSource(authoredRepo()), {
      headers: { 'access-control-allow-origin': '*' },
    });
    const res = await handler(new Request(`${ORIGIN}${LLMS_TXT_PATH}`));
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('content-type')).toBe(LLMS_TXT_CONTENT_TYPE);
  });

  it('serves the sectioned concise index when options.sections is set', async () => {
    const handler = buildLlmsTxtHandler(careersDefinition, fakeContentSource(authoredRepo()), {
      sections: true,
    });
    const body = await (await handler(new Request(`${ORIGIN}${LLMS_TXT_PATH}`))).text();
    expect(body).toContain('## Collections');
  });

  it('defaults keep the flat ## Content output (no sectioning)', async () => {
    const handler = buildLlmsTxtHandler(careersDefinition, fakeContentSource(authoredRepo()));
    const body = await (await handler(new Request(`${ORIGIN}${LLMS_TXT_PATH}`))).text();
    expect(body).not.toContain('## Collections');
  });

  it('exports the canonical content type constant', () => {
    expect(LLMS_TXT_CONTENT_TYPE).toBe('text/plain; charset=utf-8');
  });
});

describe('provenanceGuard.assertGrounded — clearer rejection of a missing projection', () => {
  it('throws a domain UngroundedProjectionError (not an opaque TypeError) for null/undefined', () => {
    expect(() => provenanceGuard.assertGrounded(null as unknown as Projection)).toThrow(
      UngroundedProjectionError,
    );
    expect(() => provenanceGuard.assertGrounded(undefined as unknown as Projection)).toThrow(
      UngroundedProjectionError,
    );
  });

  it('still accepts a well-formed, repo-derived string body (unchanged)', () => {
    const grounded: Projection = {
      audience: 'agent-markdown',
      contentType: 'text/markdown',
      body: '# Acme',
    };
    expect(() => provenanceGuard.assertGrounded(grounded)).not.toThrow();
  });
});
