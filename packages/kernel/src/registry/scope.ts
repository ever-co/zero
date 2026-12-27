/**
 * Scoped / namespaced registration + clobber detection (D4; FR-016, §33).
 *
 * Providers are bound into a named scope (default: `'root'`). Binding the SAME
 * ref in the SAME scope twice is a `TOKEN_REDECLARED` error — never a silent
 * clobber. The SAME ref in DIFFERENT scopes coexists, because scopes are
 * namespaced.
 *
 * This is the safety guarantee §33 calls out: "redeclaring a token in the same
 * scope is an error, not a surprise."
 */

import type { Binding } from './lifetime.js';
import { tokenRedeclared } from '../errors.js';

export const ROOT_SCOPE = 'root';

/**
 * A namespaced store of single-provider bindings. One winner per (scope, ref).
 *
 * Implemented as a nested `Map<scope, Map<tokenId, Binding>>` rather than a
 * single map keyed by a joined string. Joining `scope` and `tokenId` with any
 * separator is unsafe: that separator can legitimately appear inside a scope
 * name or token id, so `'a b' + 'c'` and `'a' + 'b c'` would collide, and
 * `idsInScope` could not unambiguously recover the token id by prefix-slicing.
 * The nested structure is collision-free for ANY string keys and lets diagnostic
 * enumeration avoid string surgery entirely.
 */
export class ScopedBindings {
  private readonly byScope = new Map<string, Map<string, Binding>>();

  /**
   * Bind the winning provider for `tokenId` in `scope`. Throws TOKEN_REDECLARED
   * if a provider is already bound for that exact (scope, tokenId) pair.
   */
  set(scope: string, tokenId: string, binding: Binding): void {
    let scopeMap = this.byScope.get(scope);
    if (scopeMap === undefined) {
      scopeMap = new Map<string, Binding>();
      this.byScope.set(scope, scopeMap);
    }
    if (scopeMap.has(tokenId)) {
      throw tokenRedeclared(tokenId, binding.plugin, scope);
    }
    scopeMap.set(tokenId, binding);
  }

  /** Look up the binding for (scope, tokenId), or undefined if unbound. */
  get(scope: string, tokenId: string): Binding | undefined {
    return this.byScope.get(scope)?.get(tokenId);
  }

  /** Whether (scope, tokenId) is bound. */
  has(scope: string, tokenId: string): boolean {
    return this.byScope.get(scope)?.has(tokenId) ?? false;
  }

  /** All token ids bound in a given scope (for diagnostics / unresolved checks). */
  idsInScope(scope: string): string[] {
    const scopeMap = this.byScope.get(scope);
    return scopeMap === undefined ? [] : [...scopeMap.keys()];
  }

  /** All scope names that currently hold at least one binding (for diagnostics). */
  scopes(): string[] {
    return [...this.byScope.keys()];
  }

  /** Total number of bindings across every scope (for diagnostics / metrics). */
  get size(): number {
    let total = 0;
    for (const scopeMap of this.byScope.values()) total += scopeMap.size;
    return total;
  }
}
