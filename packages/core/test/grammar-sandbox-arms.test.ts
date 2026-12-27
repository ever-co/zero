/**
 * @ever-zero/core — honest closure of two reachable real-logic arms missed by the existing suites:
 *   - decode/grammar.ts: the `boolean`-typed JSON-schema case (a `{ type: 'boolean' }` schema lowers
 *     to the `boolean` GBNF primitive);
 *   - policy/sandbox-default.ts: `isTimeout`'s NON-object arm — a guest that throws a primitive
 *     (a string, not an Error) is classified via `String(err)`, and is NOT a timeout, so the run is
 *     reported failed-but-not-terminated.
 */
import { describe, it, expect } from 'vitest';
import { jsonSchemaToGbnf } from '../src/decode/grammar.js';
import { runBounded, isBoundedSandboxAvailable } from '../src/policy/sandbox-default.js';

describe('grammar — boolean-typed schema lowers to the boolean primitive', () => {
  it('emits the `boolean` GBNF rule for a { type: "boolean" } schema', () => {
    const gbnf = jsonSchemaToGbnf({ type: 'boolean' });
    expect(gbnf).toContain('boolean');
    // For contrast, a null-typed schema lowers to the null primitive (sibling case).
    expect(jsonSchemaToGbnf({ type: 'null' })).toContain('null');
  });
});

describe('sandbox — a guest that throws a NON-object value is not a timeout (isTimeout else arm)', () => {
  it('classifies a thrown primitive string as failed-but-not-terminated', () => {
    if (!isBoundedSandboxAvailable()) return; // node:vm always present under Node; guard is belt-and-braces
    // The guest throws a bare string (not an Error) → isTimeout duck-types via String(err) → false.
    const res = runBounded("throw 'plain-string-not-an-error';", { hardTimeoutMs: 1000 });
    expect(res.ok).toBe(false);
    expect(res.terminated).toBe(false); // a non-timeout throw is failed, not terminated
  });
});
