/**
 * DurableExecutionProviderRef — the minted 055 selection token (FR-001/FR-012, T011).
 * @ever-zero/plugin · packages/plugin/test/durable-token.test.ts
 *
 * Covers: the token is minted via `defineToken<DurableExecutionProvider>('ever.durable-execution')`
 * (phantom-typed, frozen, conventional id) and is ADDITIVE — the sibling SELECTION refs
 * (`AgentRuntimeRef`, `DeployTargetRef`) still exist unchanged (the new ref sits alongside THESE,
 * the one-winner-per-ref selection tokens). Separately, `AgentProviderRef` (the ORTHOGONAL 035
 * request-path FACET token, not a sibling selection ref) is likewise unchanged — a distinct check,
 * so the selection-ref/facet-token distinction the seam is careful about stays sharp (FR-009).
 */

import { describe, it, expect } from 'vitest';
import {
  AgentProviderRef,
  AgentRuntimeRef,
  DeployTargetRef,
  DurableExecutionProviderRef,
  isConventionalTokenId,
  type DurableExecutionProvider,
  type ProviderRef,
} from '../src/index.js';

describe('DurableExecutionProviderRef — minted like every existing ref (FR-001)', () => {
  it('carries the stable id and nothing else at runtime (the phantom is erased)', () => {
    expect(DurableExecutionProviderRef.id).toBe('ever.durable-execution');
    expect(Object.keys(DurableExecutionProviderRef)).toEqual(['id']);
  });

  it('is frozen — the selection key can never be mutated after definition', () => {
    expect(Object.isFrozen(DurableExecutionProviderRef)).toBe(true);
    expect(() => {
      (DurableExecutionProviderRef as { id: string }).id = 'hijacked';
    }).toThrow();
  });

  it('follows the dotted-namespace id convention', () => {
    expect(isConventionalTokenId(DurableExecutionProviderRef.id)).toBe(true);
  });

  it('is phantom-typed against the @ever-zero/core capability (compile-time check)', () => {
    // Assignability to ProviderRef<DurableExecutionProvider> is the phantom-type contract;
    // a mistyped token would fail to compile here.
    const typed: ProviderRef<DurableExecutionProvider> = DurableExecutionProviderRef;
    expect(typed.id).toBe('ever.durable-execution');
  });
});

describe('ADDITIVE to the existing token set (FR-012, T011)', () => {
  it('the sibling SELECTION refs are unchanged — AgentRuntimeRef + DeployTargetRef', () => {
    expect(AgentRuntimeRef.id).toBe('ever.runtime');
    expect(DeployTargetRef.id).toBe('ever.deploy');
  });

  it('the refs are DISTINCT and independently selected (runtime: vs runner:, FR-009)', () => {
    const ids = new Set([AgentRuntimeRef.id, DeployTargetRef.id, DurableExecutionProviderRef.id]);
    expect(ids.size).toBe(3);
    expect(DurableExecutionProviderRef.id).not.toBe(AgentRuntimeRef.id);
  });

  it('separately: AgentProviderRef (the ORTHOGONAL 035 request-path FACET token) is unchanged', () => {
    // NOT a sibling selection ref — the request-path facet the runtime exposes. Checked apart so
    // the selection-ref/facet-token distinction stays explicit (FR-009).
    expect(AgentProviderRef.id).toBe('ever.agent');
  });
});
