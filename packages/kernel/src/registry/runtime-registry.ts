/**
 * The active-runtime registry (035, FR-003/FR-009/FR-010, §75.3, NFR-001).
 *
 * Holds the SINGLE winning `RuntimeProvider` for this environment plus the boot artefacts the
 * request pipeline needs: the booted `RuntimeHandle`, the source plugin name (`'native'` for the
 * default), and the by-name secret boundary the kernel granted the winning runtime plugin. The
 * runtime is resolved ONCE at boot (in {@link resolveRuntime}); the request path NEVER re-decides
 * it. {@link RuntimeRegistry.requestFacet} obtains the runtime's `AgentProvider`-shaped request
 * facet through the booted handle — for the native default this is the EXACT default `AgentProvider`
 * (007), so the hot path is byte-identical (NFR-001). The handle + facet are captured at boot, so
 * repeated reads return the same objects without re-booting or re-resolving.
 *
 * Vendor-free, like the rest of the kernel: it imports only the structural runtime-seam TYPES from
 * `@ever-zero/core` and the kernel's own secret-handle type (CON-001).
 *
 * @ever-zero/kernel · packages/kernel/src/registry/runtime-registry.ts
 */

import type { RuntimeProvider, RuntimeHandle, AgentProvider } from '@ever-zero/core';
import type { SecretHandle } from '../grants/secrets.js';

/** Construction inputs for the active-runtime registry (all captured once at boot). */
export interface RuntimeRegistryInit {
  /** The single winning runtime for this environment. */
  readonly runtime: RuntimeProvider;
  /** The handle returned by `runtime.boot(ctx)` — booted exactly once. */
  readonly handle: RuntimeHandle;
  /**
   * Where the winning runtime came from: `'native'` for the always-present default, or the
   * runtime plugin's name when a guest was selected in `ever.yml`.
   */
  readonly source: string;
  /**
   * The by-name secret boundary the kernel built for the winning runtime plugin (least privilege).
   * `'native'` carries no plugin grant, so this is a deny-all accessor. A blank/whitespace value is
   * surfaced as ABSENT (not-provisioned) by the accessor, never as an empty token (NFR-002).
   */
  readonly secret: (name: string) => SecretHandle;
}

/**
 * The one active runtime for this boot. Constructed once by {@link resolveRuntime} after the
 * winning runtime's `boot`/`attach` ran; held for the lifetime of the kernel so the request
 * pipeline reads the same facet/handle on every turn (resolve once — §75.3).
 */
export class RuntimeRegistry {
  /** The single winning runtime (the same object bound to `AgentRuntimeRef`). */
  readonly runtime: RuntimeProvider;
  /** The handle returned by `boot` — booted exactly once. */
  readonly handle: RuntimeHandle;
  /** `'native'` or the selected runtime plugin's name. */
  readonly source: string;
  /** The by-name secret boundary for the winning runtime plugin (least privilege, NFR-002). */
  readonly secret: (name: string) => SecretHandle;

  /** The request-path facet, captured at boot so reads never re-boot/re-resolve (NFR-001). */
  private readonly facet: AgentProvider;

  constructor(init: RuntimeRegistryInit) {
    this.runtime = init.runtime;
    this.handle = init.handle;
    this.source = init.source;
    this.secret = init.secret;
    // Obtain the facet ONCE through the booted handle. For the native default this is the EXACT
    // default `AgentProvider` (007); the request path then reuses this object byte-identically.
    this.facet = init.runtime.requestFacet(init.handle);
  }

  /**
   * The runtime's request-path facet (`AgentProvider`). Returns the SAME object on every call —
   * the runtime is resolved + its facet captured once at boot, so the request path obtains the
   * `AgentProvider` without re-resolving (FR-003, NFR-001, §75.3).
   */
  requestFacet(): AgentProvider {
    return this.facet;
  }
}
