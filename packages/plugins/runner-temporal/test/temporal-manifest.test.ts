/**
 * The Temporal runner manifest — readable WITHOUT executing the plugin (055 T040; contracts/
 * runner-temporal.ts T1/T2; FR-007a/FR-008; NFR-004/NFR-006/NFR-009).
 * @ever-zero/plugin-runner-temporal · test/temporal-manifest.test.ts
 *
 * Reads the RAW package.json `ever` block (the §73.2 manifest-without-execution path) and pins:
 * provides exactly ['ever.durable-execution']; category 'runner' / kind 'provider'; selectionKey
 * 'runner' + selectionId 'temporal' (so `runner: temporal` in ever.yml selects it); needs.secrets
 * lists ONLY TEMPORAL_API_KEY BY NAME (the connection credential); the NON-SECRET
 * address/namespace/taskQueue ride needs.net + the ever.yml `runners.temporal.*` options, NOT
 * secrets; nothing else is granted. Mirrors the sibling runner-rivet manifest test exactly.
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

describe('the static ever manifest (T1) — read from package.json, no execution', () => {
  it('binds exactly the durable-execution seam ref', () => {
    expect(pkg.name).toBe('@ever-zero/plugin-runner-temporal');
    expect(pkg.ever.provides).toEqual(['ever.durable-execution']);
  });

  it("is selected by `runner: temporal` — selectionKey 'runner', selectionId 'temporal'", () => {
    expect(pkg.ever.category).toBe('runner');
    expect(pkg.ever.kind).toBe('provider');
    expect(pkg.ever.selectionKey).toBe('runner');
    expect(pkg.ever.selectionId).toBe('temporal');
  });

  it('advertises the generalized kinds honestly (FR-002)', () => {
    expect(pkg.ever.kinds).toEqual(['console', 'rebake', 'task']);
  });
});

describe('least privilege — credential BY NAME, address NON-SECRET (T2; NFR-004/NFR-006)', () => {
  it('needs.secrets lists ONLY TEMPORAL_API_KEY (the connection credential, by NAME)', () => {
    expect(pkg.ever.needs.secrets).toEqual(['TEMPORAL_API_KEY']);
  });

  it('the address is a needs.net entry / ever.yml option — NOT a secret', () => {
    expect(pkg.ever.needs.net).toEqual(['runners.temporal.address']);
    // A manifest read without execution cannot resolve a secret-only value — so the
    // address/namespace/taskQueue MUST NOT appear under secrets (T2).
    for (const key of ['runners.temporal.address', 'runners.temporal.namespace', 'runners.temporal.taskQueue']) {
      expect(pkg.ever.needs.secrets).not.toContain(key);
    }
  });

  it('no secret VALUE appears anywhere in the manifest (names only)', () => {
    const raw = readFileSync(join(HERE, '..', 'package.json'), 'utf8');
    expect(raw).not.toMatch(/TEMPORAL_API_KEY["']?\s*[:=]\s*["'][^"']+/);
  });
});

describe('packaging invariants (the private-scope rule; the SDK stays structural)', () => {
  it('is restricted-scoped (publishable-private), NOT npm-private', () => {
    expect(pkg.publishConfig?.access).toBe('restricted');
    expect(pkg.private).toBeUndefined();
  });

  it('carries NO @temporalio/* dependency — the client surface is structural, lazily loaded (T5)', () => {
    expect(Object.keys(pkg.dependencies ?? {})).toEqual(['@ever-zero/core', '@ever-zero/plugin']);
  });
});

describe('the in-code manifest mirror matches the package manifest (NFR-009)', () => {
  // The dynamic import stays INSIDE the test (the earlier describes prove the manifest is readable
  // WITHOUT executing the plugin); its first-use vite transform can exceed the 5s default under a
  // parallel monorepo run, so this test carries an explicit timeout — a transform is not a failure.
  it('TEMPORAL_RUNNER_MANIFEST mirrors package.json exactly', { timeout: 30_000 }, async () => {
    const { TEMPORAL_RUNNER_MANIFEST } = await import('../src/plugin.js');
    expect(TEMPORAL_RUNNER_MANIFEST.name).toBe(pkg.name);
    expect([...TEMPORAL_RUNNER_MANIFEST.ever.provides]).toEqual(pkg.ever.provides);
    expect(TEMPORAL_RUNNER_MANIFEST.ever.selectionKey).toBe(pkg.ever.selectionKey);
    expect(TEMPORAL_RUNNER_MANIFEST.ever.selectionId).toBe(pkg.ever.selectionId);
    expect([...TEMPORAL_RUNNER_MANIFEST.ever.kinds]).toEqual(pkg.ever.kinds);
    expect([...TEMPORAL_RUNNER_MANIFEST.ever.needs.net]).toEqual(pkg.ever.needs.net);
    expect([...TEMPORAL_RUNNER_MANIFEST.ever.needs.secrets]).toEqual(pkg.ever.needs.secrets);
  });
});
