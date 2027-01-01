/**
 * @ever-zero/runtime-native — the native, vendor-free `RuntimeProvider` plugin (035-runtime-provider).
 *
 * Provides the native runtime behind the @ever-zero/core `AgentRuntimeRef` token (id
 * `@ever-zero/core:agent-runtime`) so `runtime: native` / `runtime: @ever-zero/runtime-native` in `ever.yml`
 * selects it EXPLICITLY — exactly one runtime wins per environment (§32). The native runtime is also
 * the zero-config default the kernel resolves when no `runtime:` is set; this package names that
 * default outright. Fully OSS, creds-free, least-privilege (all `needs` empty).
 *
 * The request-path facet is the EXACT default `AgentProvider` (007) — `requestFacet()` returns it
 * byte-identically (NFR-001) — and default capabilities report sessions/channels/schedules absent
 * (FR-013). The wrapping logic is REUSED from @ever-zero/core's `createNativeRuntime`, never duplicated.
 *
 * The default export is the `definePlugin(...)` value the kernel loads; the named exports expose the
 * native runtime factory + its typed surface for hosts and tests (FR-001, FR-013, FR-015).
 */

import { plugin } from "./plugin.js";

// The plugin value the kernel discovers + loads (provides the runtime token; FR-001).
export default plugin;

// --- The plugin value + its wiring surface ---
export { plugin, nativeRuntimeProvider, PLUGIN_NAME } from "./plugin.js";

// --- The native runtime factory + the agent-injection seam ---
export {
  makeNativeRuntime,
  nativeRuntimeFromContext,
  agentFromContext,
  NATIVE_RUNTIME_TOKEN_ID,
} from "./native-runtime.js";
export type { NativeRuntimeContext } from "./native-runtime.js";
export { createCallbackGate, type CallbackGate } from "./maintenance.js";
export {
  mountToolExtensions, toolMountPrefix, type MountedToolContext, type ToolMount, type ToolMountId,
} from "./mounts.js";
export { createSelectionCache, selectionPrefix, type SelectionKey, type SelectionRead } from "./selection.js";
export { memorySessionStore, sqliteSessionStore, type SqliteSessionStore } from "./session-store.js";
export type { Exchange, HistoryRecap, ContextInput } from "./history.js";
export type { NativeSteering } from "./steering.js";
export {
  bindSessionData, SessionDataError, type DataTarget, type SessionDataOptions,
  type DataAccess, type SessionValue, type DataWrite, type DataItem, type SessionData,
} from "./session-data.js";
export { bindSessionHook, type FollowUp, type HookResult, type SessionHook } from "./session-hooks.js";
export { sharedSqliteSessionStore, journaledSqliteSessionStore } from "./shared-sessions.js";
export {
  sessionEventKinds, type JournaledSessionStore, type SessionEvent, type SessionEventKind,
  type SessionEventPage, type SessionEventSource,
} from "./session-events.js";
export type { NativeSessionStore, NativeTurn, SessionRecord, StoredTurn, SessionFingerprints } from "./session-store.js";
export type {
  NativeConversation, NativeSession, NativeSessionScope, NativeSessionOptions, NativeSessionRuntime,
} from "./sessions.js";

export type {
  NativeInteraction, NativeInteractionContext, NativeInteractionPolicy, NativeInteractionRequest, StoredInteraction,
} from "./interactions.js";

export type {
  NativeComposition, CompositionEvent, StepSelection, CatalogEntry, TurnContext, TurnResources,
} from "./composition.js";

export { nativeCadence, type NativeCadence } from "./cadence.js";
export { sqliteScheduleProvider, withNativeSchedules } from "./scheduler.js";
export type {
  NativeSchedule, ScheduleEntry, ScheduleDelivery, TickResult, NativeScheduleFacet, NativeScheduler,
  SchedulerOptions, ScheduleAuthority, ManagedScheduleFacet, ManagedScheduler,
} from "./scheduler.js";

// --- Reused from @ever-zero/core (re-exported for hosts/tests; logic lives in core, never duplicated) ---
export { createNativeRuntime } from "@ever-zero/core";
export type {
  RuntimeProvider,
  AgentRuntime,
  RuntimeHandle,
  RuntimeCtx,
  RuntimeCapabilities,
  CapabilityState,
} from "@ever-zero/core";

// --- The token this plugin answers (re-exported for hosts/tests) ---
export { AgentRuntimeRef } from "@ever-zero/core";

/** Package version marker (pre-alpha), parity with sibling @ever-zero/* packages. */
export const VERSION = "0.0.0";
