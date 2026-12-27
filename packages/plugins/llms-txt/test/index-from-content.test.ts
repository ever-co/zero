/**
 * The core algorithm: `content → index` (§36 Table 18) and the two artifact serializers.
 *
 * These exercise the REAL lowering — selection, deterministic ordering, dedup, the synthesis of
 * fact-only entries for collections with no authored landing fact, and the exact rendered shape.
 */

import { describe, expect, it } from 'vitest';
import {
  indexFromContent,
  renderLlmsTxt,
  renderLlmsFullTxt,
} from '../src/index-from-content.js';
import type { RepoContent } from '../src/types.js';
import { authoredRepo, careersDefinition, multiWordDefinition, exampleSite } from './fixtures.js';

describe('indexFromContent — selection (FR-006)', () => {
  it('concise lists one entry per top-level collection/page, items excluded', () => {
    const index = indexFromContent(authoredRepo());
    const conciseUrls = index.concise.map((e) => e.url);
    // /jobs (collection) + /about (page); the two /jobs/* items are NOT in the concise index.
    expect(conciseUrls).toEqual(['/jobs', '/about']);
    expect(conciseUrls).not.toContain('/jobs/robotics-engineer');
  });

  it('full includes the top-level entries followed by per-item entries', () => {
    const index = indexFromContent(authoredRepo());
    const fullUrls = index.full.map((e) => e.url);
    expect(fullUrls).toEqual([
      '/jobs',
      '/about',
      '/jobs/robotics-engineer',
      '/jobs/frontend-engineer',
    ]);
  });

  it('reuses a collection authored landing fact (title/description) over a synthesized one', () => {
    const index = indexFromContent(authoredRepo());
    const jobs = index.concise.find((e) => e.url === '/jobs');
    expect(jobs).toEqual({ title: 'Jobs', url: '/jobs', description: 'open roles at Acme' });
  });

  it('inlines each full entry agent-markdown body (FR-012)', () => {
    const index = indexFromContent(authoredRepo());
    const robotics = index.full.find((e) => e.url === '/jobs/robotics-engineer');
    expect(robotics?.markdown).toContain('# Robotics Engineer');
    expect(robotics?.markdown).toContain('Design control systems.');
  });
});

describe('indexFromContent — every declared collection appears (FR-001/FR-006)', () => {
  it('synthesizes a fact-only entry for a declared collection with no authored landing fact', () => {
    // dataSchema declares `jobs` AND `about`, but the repo authors no `about` collection source.
    const repo: RepoContent = {
      site: exampleSite,
      sources: [
        { title: 'Jobs', route: '/jobs', kind: 'collection', collection: 'jobs', order: 0 },
      ],
      dataSchema: careersDefinition,
    };
    const index = indexFromContent(repo);
    const about = index.concise.find((e) => e.url === '/about');
    // title-cased name + conventional route — a mechanical function of declared facts (§5).
    expect(about).toEqual({ title: 'About', url: '/about' });
  });

  it('title-cases a multi-word collection name for the synthesized entry', () => {
    const repo: RepoContent = {
      site: exampleSite,
      sources: [],
      dataSchema: multiWordDefinition,
    };
    const index = indexFromContent(repo);
    expect(index.concise).toEqual([{ title: 'Case Studies', url: '/case-studies' }]);
  });

  it('omits the data-definition pass entirely when no dataSchema is present', () => {
    const repo: RepoContent = {
      site: exampleSite,
      sources: [{ title: 'Home', route: '/', kind: 'page' }],
    };
    const index = indexFromContent(repo);
    expect(index.concise).toEqual([{ title: 'Home', url: '/' }]);
  });
});

describe('indexFromContent — determinism (NFR-005)', () => {
  it('orders top-level entries by declared nav order then route', () => {
    const repo: RepoContent = {
      site: exampleSite,
      sources: [
        { title: 'Zeta', route: '/zeta', kind: 'page', order: 5 },
        { title: 'Alpha', route: '/alpha', kind: 'page', order: 5 }, // tie on order → route breaks it
        { title: 'First', route: '/first', kind: 'page', order: 1 },
        { title: 'NoOrder', route: '/no-order', kind: 'page' }, // absent order sorts last
      ],
    };
    const urls = indexFromContent(repo).concise.map((e) => e.url);
    expect(urls).toEqual(['/first', '/alpha', '/zeta', '/no-order']);
  });

  it('is a pure function: same RepoContent yields a deep-equal index every time', () => {
    const a = indexFromContent(authoredRepo());
    const b = indexFromContent(authoredRepo());
    expect(a).toEqual(b);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('dedups by route so a declared collection and its authored source are not listed twice', () => {
    const index = indexFromContent(authoredRepo());
    const jobsCount = index.concise.filter((e) => e.url === '/jobs').length;
    expect(jobsCount).toBe(1);
  });
});

describe('renderLlmsTxt — the /llms.txt artifact', () => {
  it('renders the site header, description, and a Markdown list under ## Content', () => {
    const index = indexFromContent(authoredRepo());
    const out = renderLlmsTxt(index);
    expect(out.startsWith('# Acme Robotics\n')).toBe(true);
    expect(out).toContain('> open roles at Acme');
    expect(out).toContain('## Content');
    expect(out).toContain('- [Jobs](/jobs): open roles at Acme');
    // `about` is BOTH a declared collection and an authored page sharing route /about; the
    // data-definition pass emits it first (synthesized, no description) and the duplicate page is
    // deduped — so the concise line is description-less. Documents the dedup precedence.
    expect(out).toContain('- [About](/about)\n');
    expect(out).not.toContain('- [About](/about): what Acme does');
    expect(out.endsWith('\n')).toBe(true);
  });

  it('omits the description line when the site has none', () => {
    const out = renderLlmsTxt({
      site: { title: 'Bare Site' },
      concise: [{ title: 'Home', url: '/' }],
      full: [],
    });
    expect(out).toContain('# Bare Site');
    expect(out).not.toContain('>');
  });

  it('collapses newlines in titles/descriptions to keep each entry one line', () => {
    const out = renderLlmsTxt({
      site: { title: 'X' },
      concise: [{ title: 'Multi\nLine', url: '/x', description: 'a\n  b' }],
      full: [],
    });
    expect(out).toContain('- [Multi Line](/x): a b');
  });
});

describe('renderLlmsFullTxt — the /llms-full.txt artifact', () => {
  it('inlines each entry body so a reading agent ingests the whole site in one fetch (FR-012)', () => {
    const index = indexFromContent(authoredRepo());
    const out = renderLlmsFullTxt(index);
    expect(out).toContain('## [Jobs](/jobs)');
    expect(out).toContain('Browse our open roles.');
    expect(out).toContain('## [Robotics Engineer](/jobs/robotics-engineer)');
    expect(out).toContain('Design control systems.');
    // The expanded view is strictly larger than the concise one.
    expect(out.length).toBeGreaterThan(renderLlmsTxt(index).length);
  });

  it('is deterministic for a given index (NFR-005)', () => {
    const index = indexFromContent(authoredRepo());
    expect(renderLlmsFullTxt(index)).toBe(renderLlmsFullTxt(index));
  });
});
