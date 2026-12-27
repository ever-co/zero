/**
 * `createNativeRuntime` — the always-present, vendor-free DEFAULT runtime (035).
 * @ever-zero/core · packages/core/src/runtime/native-runtime.ts
 *
 * Role: wrap the existing default `AgentProvider` (002/007) as a `RuntimeProvider` so the native
 *   Ever Zero runtime IS the default `AgentRuntimeRef` implementation. Its request-path facet is the
 *   EXACT `AgentProvider` passed in — `requestFacet()` returns it byte-identically, so the hot path
 *   for the native default has no added cost or indirection. Lifecycle is no-op-safe + idempotent;
 *   no sessions/channels/schedules (honestly reported absent); facts-shaped (no requiredArtifacts).
 *
 * FR/CON: FR-002 (the request-path facet is the existing default `AgentProvider`, unchanged),
 *   FR-010/NFR-004 (the native runtime is the OSS default), FR-013 (honest capabilities — all
 *   optional facets absent today), NFR-001 (byte-identical hot path — returns the EXACT agent),
 *   NFR-008 (idempotent, safe-to-call-once lifecycle), FR-015 (a v1 `AgentProvider`-only plugin
 *   keeps working, adapted by the native runtime as its host).
 *
 * Constitution: P2 (the Agent is the handler; the runtime is a swappable field — native is the
 *   default field value), P8 (selecting a guest replaces this without touching core), P6 (the
 *   facet's `Output` stays Untrusted — this wrapper adds NO trust-minting path).
 */

import type { AgentProvider } from "../agent/agent-provider.js";
import type {
  RuntimeProvider,
  RuntimeHandle,
  RuntimeCtx,
} from "./runtime-provider.js";
import type { RuntimeCapabilities } from "./capabilities.js";
import { notProvided } from "./capabilities.js";

/** A single shared handle — the native runtime runs in-process; boot is effectively a no-op. */
const NATIVE_HANDLE: RuntimeHandle = Object.freeze({ kind: "in-process" });

/** The native runtime's honest capabilities: request always; sessions/channels/schedules absent. */
const NATIVE_CAPABILITIES: RuntimeCapabilities = Object.freeze({
  request: true,
  sessions: notProvided("native runtime: no durable sessions today"),
  channels: notProvided("native runtime: no inbound channels today"),
  schedules: notProvided("native runtime: no schedules today"),
});

/**
 * Create the native Ever Zero runtime around the default `AgentProvider` (007). Generic + vendor-free:
 *   - `capabilities` = request:true; sessions/channels/schedules typed not-provided (FR-013);
 *   - `boot`/`attach`/`teardown` are no-op-safe and idempotent (NFR-008) — `boot` returns a frozen
 *     shared in-process handle, `attach`/`teardown` resolve without side effects;
 *   - `requestFacet(handle)` returns the EXACT `agent` passed in (byte-identical hot path, NFR-001);
 *   - no `sessions`/`channels`/`schedules` facets and no `requiredArtifacts` (facts-shaped).
 *
 * @param agent the default request-path `AgentProvider` (007) — returned unchanged by `requestFacet`.
 */
export function createNativeRuntime(agent: AgentProvider): RuntimeProvider {
  return {
    capabilities: NATIVE_CAPABILITIES,
    // eslint-disable-next-line @typescript-eslint/require-await -- contract is async; native is sync-safe
    async boot(_ctx: RuntimeCtx): Promise<RuntimeHandle> {
      return NATIVE_HANDLE;
    },
    // eslint-disable-next-line @typescript-eslint/require-await -- idempotent no-op (NFR-008)
    async attach(_h: RuntimeHandle): Promise<void> {
      /* no-op: the native runtime wires no optional facets */
    },
    // eslint-disable-next-line @typescript-eslint/require-await -- idempotent no-op (NFR-008)
    async teardown(_h: RuntimeHandle): Promise<void> {
      /* no-op: nothing to release; safe to call once or never */
    },
    requestFacet(_h: RuntimeHandle): AgentProvider {
      // Return the EXACT agent — no wrapper, no copy — so the native hot path is byte-identical
      // and the facet's Output stays Untrusted (NFR-001, FR-014).
      return agent;
    },
    // No sessions/channels/schedules facets (honestly absent above); no requiredArtifacts
    // (facts-shaped). Omission IS the honest "not provided" at the facet level (FR-013).
  };
}
