/**
 * The Rivet runner manifest — readable WITHOUT executing the plugin (055 T016; contracts/
 * runner-rivet.ts R1/R2; FR-007/FR-008; NFR-004/NFR-006/NFR-009).
 * @ever-zero/plugin-runner-rivet · test/rivet-manifest.test.ts
 *
 * Reads the RAW package.json `ever` block (the §73.2 manifest-without-execution path) and pins:
 * provides exactly ['ever.durable-execution']; category 'runner' / kind 'provider'; selectionKey
 * 'runner' + selectionId 'rivet' (so `runner: rivet` in ever.yml selects it); needs.secrets lists
 * ONLY RIVET_TOKEN BY NAME (the bearer credential); the NON-SECRET endpoint rides needs.net + the
 * ever.yml `runners.rivet.endpoint` option, NOT a secret; nothing else is granted.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(HERE, '..', 'package.json'), 'utf8')) as {
  name: string;
  publishConfig?: { access?: string };
  private?: boolean;
  dependencies?: Record<string, string>;
  ever: {
    provides: string[];
    category: string;
    kind: string;
    selectionKey: string;
    selectionId: string;
    kinds: string[];
    needs: { net: string[]; secrets: string[] };
  };
};

describe('the static ever manifest (R1) — read from package.json, no execution', () => {
  it('binds exactly the durable-execution seam ref', () => {
    expect(pkg.name).toBe('@ever-zero/plugin-runner-rivet');
    expect(pkg.ever.provides).toEqual(['ever.durable-execution']);
  });

  it("is selected by `runner: rivet` — selectionKey 'runner', selectionId 'rivet' (053 enrichment)", () => {
    expect(pkg.ever.category).toBe('runner');
    expect(pkg.ever.kind).toBe('provider');
    expect(pkg.ever.selectionKey).toBe('runner');
    expect(pkg.ever.selectionId).toBe('rivet');
  });

  it('advertises the generalized kinds honestly (FR-002)', () => {
    expect(pkg.ever.kinds).toEqual(['console', 'rebake', 'task']);
  });
});

describe('least privilege — secrets BY NAME, endpoint NON-SECRET (R2; NFR-004/NFR-006)', () => {
  it('needs.secrets lists ONLY RIVET_TOKEN (the bearer credential, by NAME)', () => {
    expect(pkg.ever.needs.secrets).toEqual(['RIVET_TOKEN']);
  });

  it('the endpoint is a needs.net entry / ever.yml option — NOT a secret', () => {
    expect(pkg.ever.needs.net).toEqual(['runners.rivet.endpoint']);
    // A manifest read without execution cannot resolve a secret-only value — so the endpoint MUST
    // NOT appear under secrets (R2).
    expect(pkg.ever.needs.secrets).not.toContain('runners.rivet.endpoint');
  });

  it('no secret VALUE appears anywhere in the manifest (names only)', () => {
    const raw = readFileSync(join(HERE, '..', 'package.json'), 'utf8');
    // Nothing token-shaped: no `RIVET_TOKEN=`/`: "rvt_...` style value next to the name.
    expect(raw).not.toMatch(/RIVET_TOKEN["']?\s*[:=]\s*["'][^"']+/);
  });
});

describe('packaging invariants (the private-scope rule; the SDK stays structural)', () => {
  it('is restricted-scoped (publishable-private), NOT npm-private', () => {
    expect(pkg.publishConfig?.access).toBe('restricted');
    expect(pkg.private).toBeUndefined();
  });

  it('carries NO SDK dependency — the actor surface is structural, lazily loaded (NFR-005)', () => {
    expect(Object.keys(pkg.dependencies ?? {})).toEqual(['@ever-zero/core', '@ever-zero/plugin']);
  });
});

describe('the in-code manifest mirror matches the package manifest (NFR-009)', () => {
  // The dynamic import stays INSIDE the test (the earlier describes prove the manifest is readable
  // WITHOUT executing the plugin); its first-use vite transform can exceed the 5s default under a
  // parallel monorepo run, so this test carries an explicit timeout — a transform is not a failure.
  it('RIVET_RUNNER_MANIFEST mirrors package.json exactly', { timeout: 30_000 }, async () => {
    const { RIVET_RUNNER_MANIFEST } = await import('../src/plugin.js');
    expect(RIVET_RUNNER_MANIFEST.name).toBe(pkg.name);
    expect([...RIVET_RUNNER_MANIFEST.ever.provides]).toEqual(pkg.ever.provides);
    expect(RIVET_RUNNER_MANIFEST.ever.selectionKey).toBe(pkg.ever.selectionKey);
    expect(RIVET_RUNNER_MANIFEST.ever.selectionId).toBe(pkg.ever.selectionId);
    expect([...RIVET_RUNNER_MANIFEST.ever.kinds]).toEqual(pkg.ever.kinds);
    expect([...RIVET_RUNNER_MANIFEST.ever.needs.net]).toEqual(pkg.ever.needs.net);
    expect([...RIVET_RUNNER_MANIFEST.ever.needs.secrets]).toEqual(pkg.ever.needs.secrets);
  });
});
