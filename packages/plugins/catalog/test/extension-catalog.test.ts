/**
 * Tools/integrations/models extension catalog (§48 Table 23 / §72, FR-019) — REAL ranked rows.
 */
import { describe, it, expect } from 'vitest';

import {
  listExtensionRows,
  extensionCatalog,
  listExtensionCategories,
  findExtensionRow,
  hasExtensionRow,
  findExtensionRowOrThrow,
  extensionRowsByShape,
  providerRows,
  contributionRows,
  contributionRowFamilies,
} from '../src/extension-catalog.js';

describe('Extension catalog — the new §48 Table 23 rows (FR-019)', () => {
  it('ships the Skills and Tools row families verbatim', () => {
    const { skills, tools } = contributionRowFamilies();
    expect(skills.category).toBe('Skills');
    expect(skills.examples.join(' ')).toContain('SKILL.md skills');
    expect(skills.examples.join(' ')).toContain('ranked in the Skills catalog');
    expect(tools.category).toBe('Tools');
    expect(tools.examples.join(' ')).toContain('AI-SDK tool()');
    expect(tools.examples.join(' ')).toContain('render tool loop');
  });

  it('R5: Skills and Tools are CONTRIBUTIONS, not providers', () => {
    expect(findExtensionRow('Skills')?.shape).toBe('contribution');
    expect(findExtensionRow('Tools')?.shape).toBe('contribution');
  });

  it('FR-019: every row carries the new "Ever Zero rank / when to pick" dimension', () => {
    for (const row of listExtensionRows()) {
      expect(typeof row.everRank).toBe('string');
      expect(row.everRank!.length).toBeGreaterThan(0);
    }
  });

  it('R6/FR-020: the Tools row keeps MCP-as-tools distinct from MCP-as-output (@ever-zero/mcp)', () => {
    const tools = findExtensionRow('Tools')!;
    expect(tools.everRank).toContain('MCP-AS-TOOLS');
    expect(tools.everRank).toContain('@ever-zero/mcp');
    expect(tools.everRank).toContain('MCP-as-output');
    // no MCP-as-output row exists in this (consume-direction) catalog
    expect(listExtensionRows().some((r) => /mcp.*output/i.test(r.category))).toBe(false);
  });
});

describe('Extension catalog — model/integration ranking (R7) + lookup', () => {
  it('R7: ranks a render-tier Model / agent provider default', () => {
    const model = findExtensionRow('Model / agent');
    expect(model?.shape).toBe('provider');
    expect(model?.everRank).toContain('render-tier');
  });

  it('R7: ranks default §63 integrations that wrap vendor skills', () => {
    const integ = findExtensionRow('Integration');
    expect(integ?.shape).toBe('contribution');
    expect(integ?.examples.join(' ')).toContain('posthog');
  });

  it('extensionRowsByShape partitions providers vs contributions', () => {
    const providers = extensionRowsByShape('provider').map((r) => r.category);
    const contributions = extensionRowsByShape('contribution').map((r) => r.category);
    expect(providers).toContain('Model / agent');
    expect(contributions).toEqual(expect.arrayContaining(['Skills', 'Tools', 'Integration']));
  });

  it('extensionCatalog() aliases listExtensionRows()', () => {
    expect(extensionCatalog()).toEqual(listExtensionRows());
  });

  it('findExtensionRow returns undefined for an unknown category', () => {
    expect(findExtensionRow('nope')).toBeUndefined();
  });
});

describe('Extension catalog — lookup ergonomics (additive helpers)', () => {
  it('listExtensionCategories() returns every category in authoring order', () => {
    expect(listExtensionCategories()).toEqual(listExtensionRows().map((r) => r.category));
    expect(listExtensionCategories()).toContain('Skills');
    expect(listExtensionCategories()).toContain('Tools');
  });

  it('findExtensionRow stays exact-match by default but folds case on request', () => {
    expect(findExtensionRow('skills')).toBeUndefined(); // exact: default unchanged
    expect(findExtensionRow('skills', { caseInsensitive: true })?.category).toBe('Skills');
    expect(findExtensionRow('MODEL / AGENT', { caseInsensitive: true })?.category).toBe(
      'Model / agent',
    );
  });

  it('hasExtensionRow predicate mirrors presence (with optional case-folding)', () => {
    expect(hasExtensionRow('Tools')).toBe(true);
    expect(hasExtensionRow('tools')).toBe(false);
    expect(hasExtensionRow('tools', { caseInsensitive: true })).toBe(true);
    expect(hasExtensionRow('nope')).toBe(false);
  });

  it('findExtensionRowOrThrow returns the row or throws listing known categories', () => {
    expect(findExtensionRowOrThrow('Skills').category).toBe('Skills');
    expect(() => findExtensionRowOrThrow('nope')).toThrow(/unknown extension category/);
    expect(() => findExtensionRowOrThrow('nope')).toThrow(/Skills/); // lists knowns
  });

  it('providerRows() / contributionRows() partition the catalog', () => {
    expect(providerRows()).toEqual(extensionRowsByShape('provider'));
    expect(contributionRows()).toEqual(extensionRowsByShape('contribution'));
    expect(providerRows().map((r) => r.category)).toContain('Model / agent');
    expect(contributionRows().map((r) => r.category)).toEqual(
      expect.arrayContaining(['Skills', 'Tools', 'Integration']),
    );
  });
});
