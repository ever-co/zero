/**
 * Package name resolution (027 FR-018/FR-019; catalog.policy.md R7/R8) — the single source of truth
 * short-name → REAL published Ever Zero package. Creds-free, pure-data assertions (no IO, no network).
 */
import { describe, it, expect } from 'vitest';

import {
  resolveCatalogPackage,
  resolveCatalogPackageOrThrow,
  isCatalogPackageAlias,
  catalogPackageAliases,
  catalogPackageMap,
  catalogPackages,
} from '../src/resolve.js';

describe('resolveCatalogPackage — maps friendly short names to REAL published packages', () => {
  it('resolves the canonical task aliases to their real @ever-zero/* packages', () => {
    // exactly the mappings the task names as the single source of truth
    expect(resolveCatalogPackage('ui')).toBe('@ever-zero/plugin-ui');
    expect(resolveCatalogPackage('mcp')).toBe('@ever-zero/proto-mcp');
    expect(resolveCatalogPackage('github')).toBe('@ever-zero/git-github');
    expect(resolveCatalogPackage('rest')).toBe('@ever-zero/proto-rest');
    expect(resolveCatalogPackage('ai-sdk')).toBe('@ever-zero/provider-ai-sdk');
    expect(resolveCatalogPackage('self-building')).toBe('@ever-zero/plugin-self-building');
  });

  it('resolves the OPT-IN model providers (go-live path: 0 add openrouter/anthropic/local)', () => {
    // Regression: these published providers had NO alias, so `0 add openrouter` fell through to the
    // community convention `ever-plugin-provider-ai-openrouter` and 404'd — the local CLI had no
    // working go-live path off the deterministic offline floor. Every friendly + `provider-`-prefixed
    // + `ai-`-prefixed alias must resolve to the REAL published package.
    expect(resolveCatalogPackage('openrouter')).toBe('@ever-zero/provider-ai-openrouter');
    expect(resolveCatalogPackage('provider-ai-openrouter')).toBe('@ever-zero/provider-ai-openrouter');
    expect(resolveCatalogPackage('ai-openrouter')).toBe('@ever-zero/provider-ai-openrouter');
    expect(resolveCatalogPackage('anthropic')).toBe('@ever-zero/provider-ai-anthropic');
    expect(resolveCatalogPackage('provider-ai-anthropic')).toBe('@ever-zero/provider-ai-anthropic');
    expect(resolveCatalogPackage('ai-anthropic')).toBe('@ever-zero/provider-ai-anthropic');
    expect(resolveCatalogPackage('local')).toBe('@ever-zero/provider-ai-local');
    expect(resolveCatalogPackage('provider-ai-local')).toBe('@ever-zero/provider-ai-local');
    expect(resolveCatalogPackage('ai-local')).toBe('@ever-zero/provider-ai-local');
    // none of them fall back to the broken community convention any more
    expect(resolveCatalogPackage('openrouter')).not.toMatch(/^ever-plugin-/);
  });

  it('resolves the LOCAL agent-CLI providers (bare `0` detects + offers a model you already have)', () => {
    // These shell a locally-installed agent CLI (NO Ever Zero key, no network) — bare `0` detects them on
    // PATH and offers to wire them. Every friendly + `provider-`-prefixed alias must map to the REAL
    // published package, never the broken community `ever-plugin-<name>` convention.
    expect(resolveCatalogPackage('claude-code')).toBe('@ever-zero/provider-claude-code');
    expect(resolveCatalogPackage('claude')).toBe('@ever-zero/provider-claude-code');
    expect(resolveCatalogPackage('provider-claude-code')).toBe('@ever-zero/provider-claude-code');
    expect(resolveCatalogPackage('codex')).toBe('@ever-zero/provider-codex');
    expect(resolveCatalogPackage('provider-codex')).toBe('@ever-zero/provider-codex');
    // case-insensitive + trimmed like every other alias
    expect(resolveCatalogPackage('  Claude-Code  ')).toBe('@ever-zero/provider-claude-code');
    expect(resolveCatalogPackage('CODEX')).toBe('@ever-zero/provider-codex');
    // never the broken community convention
    expect(resolveCatalogPackage('claude-code')).not.toMatch(/^ever-plugin-/);
    expect(resolveCatalogPackage('codex')).not.toMatch(/^ever-plugin-/);
  });

  it('resolves the wider catalog of aliases (protocols, git, deploy, kits, output)', () => {
    expect(resolveCatalogPackage('graphql')).toBe('@ever-zero/proto-graphql');
    expect(resolveCatalogPackage('mcp-apps')).toBe('@ever-zero/proto-mcp-apps');
    expect(resolveCatalogPackage('gitlab')).toBe('@ever-zero/git-gitlab');
    expect(resolveCatalogPackage('git')).toBe('@ever-zero/git-generic');
    expect(resolveCatalogPackage('vercel')).toBe('@ever-zero/deploy-vercel');
    expect(resolveCatalogPackage('cloudflare')).toBe('@ever-zero/deploy-cloudflare');
    expect(resolveCatalogPackage('node')).toBe('@ever-zero/deploy-node');
    // Cloud deploy targets (pricing Phase 5 §5.1) — friendly + `deploy-`-prefixed aliases both map.
    expect(resolveCatalogPackage('aws')).toBe('@ever-zero/deploy-aws');
    expect(resolveCatalogPackage('deploy-aws')).toBe('@ever-zero/deploy-aws');
    expect(resolveCatalogPackage('azure')).toBe('@ever-zero/deploy-azure');
    expect(resolveCatalogPackage('digitalocean')).toBe('@ever-zero/deploy-digitalocean');
    // BYO-Kubernetes deploy target (pricing Phase 6 §5.1 row 4) — friendly, `deploy-`-prefixed, and
    // the `k8s` shorthand all map to the one package.
    expect(resolveCatalogPackage('kubernetes')).toBe('@ever-zero/deploy-kubernetes');
    expect(resolveCatalogPackage('deploy-kubernetes')).toBe('@ever-zero/deploy-kubernetes');
    expect(resolveCatalogPackage('k8s')).toBe('@ever-zero/deploy-kubernetes');
    expect(resolveCatalogPackage('html')).toBe('@ever-zero/kit-html');
    // OPT-IN additional render target (004/018): the ecosystem React renderer for `output: app:rsc`.
    expect(resolveCatalogPackage('react')).toBe('@ever-zero/render-react');
    expect(resolveCatalogPackage('render-react')).toBe('@ever-zero/render-react');
    expect(resolveCatalogPackage('rsc')).toBe('@ever-zero/render-react');
    // OPT-IN additional render target (018 FR-006): the pragmatic-first mobile renderer for `output: mobile`.
    expect(resolveCatalogPackage('mobile')).toBe('@ever-zero/render-mobile');
    expect(resolveCatalogPackage('render-mobile')).toBe('@ever-zero/render-mobile');
    expect(resolveCatalogPackage('capacitor')).toBe('@ever-zero/render-mobile');
    expect(resolveCatalogPackage('llms-txt')).toBe('@ever-zero/llms-txt');
    expect(resolveCatalogPackage('catalog')).toBe('@ever-zero/catalog');
  });

  it('also accepts the full package suffix as an alias (e.g. proto-mcp, plugin-ui)', () => {
    expect(resolveCatalogPackage('proto-mcp')).toBe('@ever-zero/proto-mcp');
    expect(resolveCatalogPackage('plugin-ui')).toBe('@ever-zero/plugin-ui');
    expect(resolveCatalogPackage('provider-ai-sdk')).toBe('@ever-zero/provider-ai-sdk');
    expect(resolveCatalogPackage('plugin-self-building')).toBe('@ever-zero/plugin-self-building');
  });

  it('is case-insensitive for alias keys', () => {
    expect(resolveCatalogPackage('UI')).toBe('@ever-zero/plugin-ui');
    expect(resolveCatalogPackage('GitHub')).toBe('@ever-zero/git-github');
    expect(resolveCatalogPackage('AI-SDK')).toBe('@ever-zero/provider-ai-sdk');
  });

  it('trims surrounding whitespace before resolving', () => {
    expect(resolveCatalogPackage('  ui  ')).toBe('@ever-zero/plugin-ui');
    expect(resolveCatalogPackage('\tmcp\n')).toBe('@ever-zero/proto-mcp');
  });

  it('passes an already-qualified reference through UNCHANGED (never re-maps a real reference)', () => {
    // scoped
    expect(resolveCatalogPackage('@ever-zero/plugin-ui')).toBe('@ever-zero/plugin-ui');
    expect(resolveCatalogPackage('@acme/ever-thing')).toBe('@acme/ever-thing');
    // path-bearing
    expect(resolveCatalogPackage('owner/pkg')).toBe('owner/pkg');
    // ever- prefixed (the community/CLI convention)
    expect(resolveCatalogPackage('ever-plugin-ui')).toBe('ever-plugin-ui');
    // case of a qualified reference is preserved (not lower-cased)
    expect(resolveCatalogPackage('@Acme/Thing')).toBe('@Acme/Thing');
  });

  it('resolves the 054 server-sandbox provider aliases (agentos backend + vercel sandbox)', () => {
    // Spec 054: `0 add agentos` must install `@ever-zero/plugin-sandbox-agentos` — the aliases exist now.
    expect(resolveCatalogPackage('agentos')).toBe('@ever-zero/plugin-sandbox-agentos');
    expect(resolveCatalogPackage('sandbox-agentos')).toBe('@ever-zero/plugin-sandbox-agentos');
    expect(resolveCatalogPackage('plugin-sandbox-agentos')).toBe('@ever-zero/plugin-sandbox-agentos');
    expect(resolveCatalogPackage('sandbox-vercel')).toBe('@ever-zero/plugin-sandbox-vercel');
    expect(resolveCatalogPackage('vercel-sandbox')).toBe('@ever-zero/plugin-sandbox-vercel');
    // never the broken double/community convention
    for (const n of ['agentos', 'sandbox-agentos', 'plugin-sandbox-agentos']) {
      expect(resolveCatalogPackage(n)).not.toMatch(/^ever-plugin-/);
      expect(resolveCatalogPackage(n)).not.toContain('plugin-plugin');
    }
  });

  it('normalizes a bare FIRST-PARTY family name to @ever-zero/* instead of a double-prefix (sandbox-agentos bug)', () => {
    // A bare `plugin-<x>` / `sandbox-<x>` is a real `@ever-zero/*` package spelled without the scope — the
    // catalog normalizes it (so the CLI never double-prefixes it to `ever-plugin-plugin-<x>`).
    expect(resolveCatalogPackage('plugin-brand-new')).toBe('@ever-zero/plugin-brand-new');
    expect(resolveCatalogPackage('sandbox-brand-new')).toBe('@ever-zero/plugin-sandbox-brand-new');
    expect(resolveCatalogPackage('proto-brand-new')).toBe('@ever-zero/proto-brand-new');
    expect(resolveCatalogPackage('provider-brand-new')).toBe('@ever-zero/provider-brand-new');
  });

  it('returns undefined for a name it does not own (caller falls back to its own convention)', () => {
    expect(resolveCatalogPackage('not-a-real-alias')).toBeUndefined();
    expect(resolveCatalogPackage('community-plugin')).toBeUndefined();
    expect(resolveCatalogPackage('')).toBeUndefined();
    expect(resolveCatalogPackage('   ')).toBeUndefined();
    // non-string input degrades safely (additive robustness)
    expect(resolveCatalogPackage(undefined as unknown as string)).toBeUndefined();
    expect(resolveCatalogPackage(null as unknown as string)).toBeUndefined();
  });
});

describe('resolveCatalogPackageOrThrow — throwing companion', () => {
  it('returns the real package for a known alias / qualified reference', () => {
    expect(resolveCatalogPackageOrThrow('mcp')).toBe('@ever-zero/proto-mcp');
    expect(resolveCatalogPackageOrThrow('@acme/ever-thing')).toBe('@acme/ever-thing');
  });

  it('throws a clear error listing known aliases on a miss', () => {
    expect(() => resolveCatalogPackageOrThrow('nope')).toThrow(/unknown package short name/);
    expect(() => resolveCatalogPackageOrThrow('nope')).toThrow(/ui/); // lists knowns
  });
});

describe('isCatalogPackageAlias — predicate', () => {
  it('is true only for curated aliases, false for qualified refs and unknowns', () => {
    expect(isCatalogPackageAlias('ui')).toBe(true);
    expect(isCatalogPackageAlias('AI-SDK')).toBe(true); // case-insensitive
    expect(isCatalogPackageAlias('@ever-zero/plugin-ui')).toBe(false); // already qualified
    expect(isCatalogPackageAlias('ever-plugin-ui')).toBe(false); // already qualified
    expect(isCatalogPackageAlias('nope')).toBe(false);
    expect(isCatalogPackageAlias('')).toBe(false);
    expect(isCatalogPackageAlias(undefined as unknown as string)).toBe(false);
  });
});

describe('catalogPackageAliases / catalogPackageMap / catalogPackages — the table as DATA (R8)', () => {
  it('catalogPackageAliases() returns every alias, sorted, all resolvable', () => {
    const aliases = catalogPackageAliases();
    expect(aliases.length).toBeGreaterThan(0);
    expect([...aliases]).toEqual([...aliases].sort()); // sorted
    expect(new Set(aliases).size).toBe(aliases.length); // distinct
    for (const a of aliases) {
      expect(resolveCatalogPackage(a)).toBeDefined();
      expect(isCatalogPackageAlias(a)).toBe(true);
    }
  });

  it('includes the canonical task aliases', () => {
    const aliases = catalogPackageAliases();
    for (const a of ['ui', 'mcp', 'github', 'rest', 'ai-sdk', 'self-building']) {
      expect(aliases).toContain(a);
    }
  });

  it('catalogPackageMap() exposes a frozen table (single source of truth, immutable)', () => {
    const map = catalogPackageMap();
    expect(Object.isFrozen(map)).toBe(true);
    expect(map['ui']).toBe('@ever-zero/plugin-ui');
    expect(map['mcp']).toBe('@ever-zero/proto-mcp');
  });

  it('catalogPackages() returns the distinct REAL packages, sorted', () => {
    const pkgs = catalogPackages();
    expect([...pkgs]).toEqual([...pkgs].sort());
    expect(new Set(pkgs).size).toBe(pkgs.length); // de-duplicated across multi-alias packages
    // every value is a real scoped @ever-zero/* package
    for (const p of pkgs) expect(p.startsWith('@ever-zero/')).toBe(true);
    expect(pkgs).toContain('@ever-zero/plugin-ui');
    expect(pkgs).toContain('@ever-zero/proto-mcp');
    expect(pkgs).toContain('@ever-zero/provider-ai-sdk');
  });

  it('every mapped value is a fixpoint: resolving a real package returns itself unchanged', () => {
    for (const pkg of catalogPackages()) {
      expect(resolveCatalogPackage(pkg)).toBe(pkg);
    }
  });
});

describe('resolveCatalogPackage — coherence with the Skills catalog (skills are NOT packages)', () => {
  it('a catalogued skill name is NOT a package alias (0 add routes skills to .ever/skills/)', () => {
    // these are SKILL names (installed as facts), not plugin packages — must not resolve to a package
    expect(resolveCatalogPackage('query-postgres')).toBeUndefined();
    expect(resolveCatalogPackage('posthog-setup')).toBeUndefined();
    expect(resolveCatalogPackage('seo-audit')).toBeUndefined();
  });
});

describe('resolveCatalogPackage — the opt-in OpenGap compatibility plugin (045 T041)', () => {
  it('resolves the opengap short name and its package suffix to @ever-zero/plugin-opengap', () => {
    // `0 add opengap` (and the explicit `plugin-opengap` suffix) installs the opt-in
    // integration plugin. Data-only entry: a runtime install, never build-wired (R8, Principle 9).
    expect(resolveCatalogPackage('opengap')).toBe('@ever-zero/plugin-opengap');
    expect(resolveCatalogPackage('plugin-opengap')).toBe('@ever-zero/plugin-opengap');
  });

  it('the opengap aliases are case-insensitive and trimmed like every other alias', () => {
    expect(resolveCatalogPackage('OpenGap')).toBe('@ever-zero/plugin-opengap');
    expect(resolveCatalogPackage('  opengap  ')).toBe('@ever-zero/plugin-opengap');
  });

  it('the opengap aliases are listed in the catalog vocabulary + packages', () => {
    expect(catalogPackageAliases()).toContain('opengap');
    expect(catalogPackageAliases()).toContain('plugin-opengap');
    expect(catalogPackages()).toContain('@ever-zero/plugin-opengap');
  });
});
