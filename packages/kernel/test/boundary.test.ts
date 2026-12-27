/**
 * @ever-zero/kernel — dependency-boundary scan (NFR-001 / CON-001; FR-016 / D4s).
 *
 * The kernel is the lifecycle substrate — it loads plugins, runs the typed hook bus, resolves config,
 * and hands out capabilities via the typed registry — but it carries NO vendor dependency. No kernel
 * source file may import a concrete model SDK, agent framework, retrieval/decode engine, git library,
 * or schema validator. We assert this by statically scanning the real `src/` tree, mirroring
 * `@ever-zero/core`'s `edge-and-boundary.test.ts`. The ONLY external imports allowed are the kernel's four
 * declared dependencies (package.json): `@ever-zero/core`, `@ever-zero/plugin`, `@standard-schema/spec`, and
 * `hookable` — plus `node:` builtins and relative imports. If the kernel ever grows a vendor
 * dependency, this test fails loudly.
 *
 * @ever-zero/kernel · packages/kernel/test/boundary.test.ts
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC_DIR = join(HERE, '..', 'src');

/** Recursively collect every .ts file under a directory. */
function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...collectTsFiles(full));
    else if (entry.endsWith('.ts')) out.push(full);
  }
  return out;
}

/**
 * Extract the module specifiers of every static `import ... from "x"` / `export ... from "x"`.
 *
 * Captured specifiers that are not plausible module ids — those containing whitespace or a `${`
 * template marker — are dropped: a real module specifier never contains either, and the lazy
 * `[\s\S]*?` can otherwise wander from an `import`/`export` keyword into a `from '…'` substring of an
 * unrelated string literal (e.g. an error message like `… from '${tier}' to '${next}'`), producing a
 * bogus "import" of `${tier}`. This filter is strictly additive — it never hides a real dependency
 * (every legitimate module id passes it).
 */
function importSpecifiers(source: string): string[] {
  const specs: string[] = [];
  const re = /(?:import|export)[\s\S]*?from\s*["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) {
    const spec = m[1]!;
    if (/\s/.test(spec) || spec.includes('${')) continue; // not a real module specifier
    specs.push(spec);
  }
  return specs;
}

const FILES = collectTsFiles(SRC_DIR);

describe('FR-016 / NFR-001 / CON-001: @ever-zero/kernel imports no concrete vendor/framework/engine', () => {
  // The kernel's ONLY permitted external (non-node:, non-relative) imports — its package.json deps.
  const ALLOWED = new Set(['@ever-zero/core', '@ever-zero/plugin', '@standard-schema/spec', 'hookable']);

  // A representative deny-list of model SDKs, agent frameworks, retrieval & decode engines, git libs,
  // and schema validators (the same categories @ever-zero/core scans for).
  const FORBIDDEN = [
    'openai',
    '@anthropic-ai/sdk',
    'ai', // Vercel AI SDK
    '@ai-sdk/',
    'langchain',
    '@langchain/',
    'langgraph',
    'llamaindex',
    'mastra',
    '@mastra/',
    'ollama',
    'zod',
    'valibot',
    'arktype',
    'xgrammar',
    'llguidance',
    'outlines',
    'vllm',
    'pinecone',
    '@pinecone-database/',
    'weaviate',
    'chromadb',
    'qdrant',
    'simple-git',
    'isomorphic-git',
    'nodegit',
  ];

  it('collects a non-empty src tree to scan (sanity)', () => {
    expect(FILES.length).toBeGreaterThan(5);
  });

  it('no src file imports a forbidden vendor module', () => {
    const offenders: string[] = [];
    for (const file of FILES) {
      for (const s of importSpecifiers(readFileSync(file, 'utf8'))) {
        if (FORBIDDEN.some((f) => s === f || s.startsWith(f))) {
          offenders.push(`${file}: ${s}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('every external import is one of the four declared deps (no silent dependency growth)', () => {
    const unexpected: string[] = [];
    for (const file of FILES) {
      for (const s of importSpecifiers(readFileSync(file, 'utf8'))) {
        if (s.startsWith('.') || s.startsWith('node:')) continue; // relative + node builtins are fine
        // allow an exact package match or a subpath import (e.g. "@ever-zero/core/watch")
        const base = s.startsWith('@') ? s.split('/').slice(0, 2).join('/') : s.split('/')[0]!;
        if (!ALLOWED.has(base)) unexpected.push(`${file}: ${s}`);
      }
    }
    expect(unexpected).toEqual([]);
  });
});
