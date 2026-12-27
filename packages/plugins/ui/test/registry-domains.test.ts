/**
 * 052-domains registry widening (FR-008/FR-012/FR-021, NFR-004) — the ADDITIVE `deploy` block:
 * a LEGACY-only `deploy.domain` entry still parses and round-trips (nothing removed); the NEW
 * `deploy.domains: string[]` parses (unique, normalized FQDNs — a non-FQDN/duplicate is a
 * validation ISSUE, never a silent drop); the strict allow-list still rejects any other key
 * (registry-not-vault — no `content`, no secret); and the BINDING `attachedDomainsOf` union
 * de-duplicates `domain ∪ domains` with the legacy value ALWAYS counted — a legacy-only entry
 * SURVIVES the union (the drop-regression guard, asserted not optional).
 */

import { describe, expect, it } from 'vitest';
import {
  attachedDomainsOf,
  parseProjectEntry,
  PROJECT_DEPLOY_KEYS,
} from '../src/workspace/registry-schema.js';

const base = {
  name: 'acme-careers',
  dataRepo: { host: 'github', owner: 'acme', repo: 'acme-careers' },
};

describe('the widened deploy block (FR-012, NFR-004 — additive only)', () => {
  it('a LEGACY-only deploy.domain entry still parses and round-trips unchanged', () => {
    const result = parseProjectEntry({ ...base, deploy: { target: 'node', domain: 'old.example.com' } });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.deploy).toEqual({ target: 'node', domain: 'old.example.com' });
    }
  });

  it('the NEW deploy.domains string[] parses alongside the legacy field', () => {
    const result = parseProjectEntry({
      ...base,
      deploy: { domain: 'old.example.com', domains: ['a.example.com', 'b.example.com'] },
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.deploy?.domains).toEqual(['a.example.com', 'b.example.com']);
      expect(result.value.deploy?.domain).toBe('old.example.com'); // legacy honored, never dropped
    }
  });

  it('the allow-list is exactly [target, domain, domains] and stays strict (registry-not-vault)', () => {
    expect([...PROJECT_DEPLOY_KEYS]).toEqual(['target', 'domain', 'domains']);
    const smuggled = parseProjectEntry({ ...base, deploy: { domains: ['a.example.com'], content: 'nope' } });
    expect(smuggled.ok).toBe(false);
    if (!smuggled.ok) {
      expect(smuggled.issues.some((i) => i.path === 'project.deploy.content')).toBe(true);
    }
  });

  it('a non-FQDN or duplicate entry in domains is a validation ISSUE, not a silent drop', () => {
    const bad = parseProjectEntry({
      ...base,
      deploy: { domains: ['not a domain', 'a.example.com', 'a.example.com'] },
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.issues.some((i) => i.path === 'project.deploy.domains[0]')).toBe(true); // non-FQDN
      expect(bad.issues.some((i) => i.message.includes('duplicate'))).toBe(true); // duplicate
    }
    const notArray = parseProjectEntry({ ...base, deploy: { domains: 'a.example.com' } });
    expect(notArray.ok).toBe(false);
  });
});

describe('attachedDomainsOf — the BINDING legacy union (FR-021, scenario 7)', () => {
  it('a LEGACY-only deploy.domain entry SURVIVES the union (never lost)', () => {
    expect(attachedDomainsOf({ domain: 'old.example.com' })).toEqual(['old.example.com']);
  });

  it('unions and DE-DUPLICATES domain ∪ domains (legacy counted first)', () => {
    expect(
      attachedDomainsOf({
        domain: 'Old.Example.com',
        domains: ['a.example.com', 'old.example.com', 'a.example.com'],
      }),
    ).toEqual(['old.example.com', 'a.example.com']);
  });

  it('handles absent/empty blocks honestly', () => {
    expect(attachedDomainsOf(undefined)).toEqual([]);
    expect(attachedDomainsOf({})).toEqual([]);
    expect(attachedDomainsOf({ domains: ['a.example.com'] })).toEqual(['a.example.com']);
  });
});
