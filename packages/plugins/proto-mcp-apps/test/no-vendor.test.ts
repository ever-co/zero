/**
 * no-vendor.test.ts — single notable third-party dep + no vendor/agent-host SDK edge (guardrail).
 * CON-001, FR-013, NFR-005, Principle 8.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const pkgPath = fileURLToPath(new URL('../package.json', import.meta.url));
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  ever?: { contributes?: string[]; needs?: Record<string, unknown> };
};

const deps = pkg.dependencies ?? {};
const devDeps = pkg.devDependencies ?? {};

describe('no-vendor / single-dep audit (CON-001)', () => {
  it('the only notable third-party runtime dep is @modelcontextprotocol/ext-apps (FR-013)', () => {
    const thirdParty = Object.keys(deps).filter((d) => !d.startsWith('@ever-zero/'));
    expect(thirdParty).toEqual(['@modelcontextprotocol/ext-apps']);
  });

  it('depends on @ever-zero/plugin + @ever-zero/core via workspace:* (types-only consumption)', () => {
    expect(deps['@ever-zero/plugin']).toBe('workspace:*');
    expect(deps['@ever-zero/core']).toBe('workspace:*');
  });

  it('carries NO agent-host SDK edge (Claude/ChatGPT/Goose) (NFR-005)', () => {
    const all = { ...deps, ...devDeps };
    for (const name of Object.keys(all)) {
      expect(name.toLowerCase()).not.toContain('openai');
      expect(name.toLowerCase()).not.toContain('anthropic');
      expect(name.toLowerCase()).not.toContain('goose');
      expect(name).not.toBe('@mcp-ui/server'); // legacy mcp-ui is not the primary surface (FR-013)
    }
  });

  it('contributes to ever.protocol with least-privilege needs (FR-009, FR-016)', () => {
    expect(pkg.ever?.contributes).toEqual(['ever.protocol']);
    expect(pkg.ever?.needs).toEqual({}); // no direct network/fs/secret grant of its own
  });
});
