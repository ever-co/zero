/**
 * T051 (guardrail) — no code path in the importer writes a code file into the repo (FR-022, NFR-005,
 * Principle 1). A property-style sweep over many entry shapes asserts `planImport` NEVER produces a
 * non-fact kind or a code-shaped path, and `commitImport` re-guards every path before writing.
 */
import { describe, expect, it } from 'vitest';

import { commitImport, planImport, type CommitInput, type SourceEntry } from '../src/index.js';

const FACT_KINDS = new Set(['markdown', 'yaml', 'json', 'asset']);
const CODE_RE = /\.(ts|tsx|js|jsx|mjs|cjs|py|rb|go|rs|java|php|sh)$/i;

// A broad matrix of adversarial entry shapes — ids/collections that LOOK like code, code-ish fields,
// bodies with code fences, and both record formats.
const matrix: readonly SourceEntry[] = [
  { id: 'index.ts', collection: 'src', fields: { a: 1 }, body: '```ts\nexport const x = 1\n```' },
  { id: 'server.js', collection: 'app', fields: {} },
  { id: 'weird name!!', collection: 'a/b', fields: { note: 'has `code`' }, recordFormat: 'json' },
  { id: 'ok', collection: 'jobs', fields: { title: 'x' }, body: 'body', assets: [{ filename: 'a.png', bytes: new Uint8Array([1]) }] },
  { id: 'ok2', collection: 'jobs', fields: { title: 'y' }, recordFormat: 'yaml' },
];

describe('facts-only audit (FR-022, Principle 1)', () => {
  it('every file planImport emits — across an adversarial matrix — is a FACT kind at a fact path', () => {
    const plan = planImport({ entries: matrix, options: { assets: 'fetch-into-repo' } });
    for (const f of plan.files) {
      expect(FACT_KINDS.has(f.kind), `${f.path} → ${f.kind}`).toBe(true);
      expect(CODE_RE.test(f.path), f.path).toBe(false);
    }
    // An id that looked like code (`index.ts`) lands as a fact file (`.md`), NOT as `index.ts`.
    expect(plan.files.some((f) => f.path === 'src/index-ts.md')).toBe(true);
    expect(plan.files.some((f) => f.path.endsWith('.ts'))).toBe(false);
  });

  it('commitImport re-guards paths and only ever writes fact files', async () => {
    const captured: CommitInput[] = [];
    const commit = async (input: CommitInput) => {
      captured.push(input);
      return { sha: 'a'.repeat(40) };
    };
    const plan = planImport({ entries: matrix, options: { assets: 'fetch-into-repo' } });
    const { result, commit: done } = await commitImport(plan, commit, { message: 'import' });
    expect(done?.sha).toMatch(/^[a-f0-9]{40}$/);
    expect(captured).toHaveLength(1);
    for (const f of captured[0]!.files) {
      expect('bytes' in f).toBe(true); // every file carries bytes (text UTF-8 encoded / asset raw)
      expect(CODE_RE.test(f.path), f.path).toBe(false);
    }
    // Metadata result mirrors the plan (fact kinds only).
    expect(result.files.every((f) => FACT_KINDS.has(f.kind))).toBe(true);
  });

  it('an empty plan commits NOTHING (no phantom commit)', async () => {
    let calls = 0;
    const commit = async () => {
      calls++;
      return { sha: 'b'.repeat(40) };
    };
    const plan = planImport({ entries: [], options: { assets: 'fetch-into-repo' } });
    const { commit: done } = await commitImport(plan, commit, { message: 'noop' });
    expect(calls).toBe(0);
    expect(done).toBeUndefined();
  });
});
