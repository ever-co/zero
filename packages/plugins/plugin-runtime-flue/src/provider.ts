/**
 * @ever-zero/plugin-runtime-flue · provider.ts — `FlueRuntime`, the runtime behind AgentRuntimeRef (035).
 *
 * Role (044, FR-003/FR-011/FR-012): the REAL 035 `RuntimeProvider`/`AgentRuntime` — `boot`
 *   materializes the project (037) + prepares the engine; `attach`/`teardown` are idempotent;
 *   `requestFacet(h)` returns an `AgentProvider` whose `generate`/`stream` run ONE in-process Flue
 *   turn (the request path is `requestFacet()`, NOT a `run`/`stream` pair — correction #2). Output is
 *   born `Untrusted` and clears the policy gate before projection (P6). The plugin provides this
 *   behind @ever-zero/core's `AgentRuntimeRef` (id `@ever-zero/core:agent-runtime`); it mints NO new token
 *   (correction #3). The runtime is CODE-SHAPED — it declares `requiredArtifacts` (hands off to 037).
 *
 * Implemented (T026 + the end-to-end wiring). The in-process Flue engine is obtained at boot
 *   behind the selected-and-installed path; `requestFacet` returns a LAZY facet (mirrors
 *   @ever-zero/plugin-runtime-eve) so the kernel's RuntimeRegistry can capture it at boot without an engine,
 *   and the FR-022 fail-closed error fires only on an actual `generate`/`stream` — never a fabricated turn.
 */

import { runtimeCapabilityNotProvided as notProvided } from "@ever-zero/core";
import {
  makeAsyncLazyInProcessFacet,
  loadRealFlueEngine,
  type FlueInProcessEngine,
} from "./run/in-process.js";
import { FLUE_TARGET } from "./contracts.js";
import type {
  AgentProvider,
  RuntimeProvider,
  RuntimeCtx,
  RuntimeHandle,
  RuntimeCapabilities,
  ArtifactTarget,
  RequiredArtifactsManifest,
} from "@ever-zero/core";

/** The boot/context the kernel injects (mirrors runtime-native's injection seam). */
export interface FlueRuntimeContext {
  /** The host-injected default `AgentProvider` used for AI tool-body codegen (fails loud if absent). */
  readonly agent?: AgentProvider;
  readonly boot?: { readonly agent?: AgentProvider };
  /**
   * The in-process Flue engine the request-path facet drives. Obtained behind the selected-and-
   * installed boot path (via `@flue/runtime`); injected here so tests stay creds-free + Flue-free.
   * When absent, the request path falls through to the REAL loader over {@link entryModule} (FR-011).
   */
  readonly engine?: FlueInProcessEngine;
  /**
   * The module specifier of the staged + gated agent ENTRY module (`agents/<name>.ts` after the
   * render-setup stage). When no stub `engine` is injected, the request-path facet imports THIS module
   * via `@flue/runtime` on the first `generate()`/`stream()` and runs one Flue turn (FR-011; the real
   * in-process leg). Absent both an `engine` and this specifier, the facet fails closed (FR-022). The
   * host (the kernel's render-setup wiring) supplies the resolved absolute path to the staged entry.
   */
  readonly entryModule?: string;
  /**
   * The runtime-scoped `runtime.flue` options block the KERNEL threads onto the factory context
   * (035 `resolveRuntime` / `RuntimeCtx.options`). The offline injection seam — the in-process
   * `engine` and (optionally) the default `agent` — may ride here when the runtime is selected through
   * the REAL kernel boot, because a plugin factory receives `ctx.options`, not the top-level
   * `FlueRuntimeContext` a direct `makeFlueRuntime(...)` caller passes. This MIRRORS the eve runtime's
   * `injectedDeps(ctx.options)` precedent so a creds-free `runtime: flue` boot through the kernel can
   * inject a stub engine with no `@flue/runtime` installed (FR-022). Additive: a direct caller that
   * passes `engine`/`agent` at the top level is unaffected.
   */
  readonly options?: Record<string, unknown>;
}

/** Read an injected `FlueInProcessEngine` off either the top-level ctx or the kernel `options` block. */
function engineFromContext(ctx: FlueRuntimeContext): FlueInProcessEngine | undefined {
  if (ctx.engine !== undefined) return ctx.engine;
  const fromOptions = ctx.options?.["engine"];
  // Structural guard: a usable engine exposes `runOnce`/`streamOnce` (no @flue type leaks; NFR-003).
  if (
    fromOptions !== null &&
    typeof fromOptions === "object" &&
    typeof (fromOptions as FlueInProcessEngine).runOnce === "function" &&
    typeof (fromOptions as FlueInProcessEngine).streamOnce === "function"
  ) {
    return fromOptions as FlueInProcessEngine;
  }
  return undefined;
}

/** Read the staged agent ENTRY module specifier off either the top-level ctx or the kernel options. */
function entryModuleFromContext(ctx: FlueRuntimeContext): string | undefined {
  if (typeof ctx.entryModule === "string" && ctx.entryModule.length > 0) return ctx.entryModule;
  const fromOptions = ctx.options?.["entryModule"];
  return typeof fromOptions === "string" && fromOptions.length > 0 ? fromOptions : undefined;
}

/**
 * Resolve the in-process engine or fail LOUD (FR-022) — invoked ONLY when a request is issued. An
 * injected stub engine wins (creds-free tests); otherwise the REAL loader imports the staged agent
 * entry module via `@flue/runtime` (the selected-and-installed boot path, FR-011). Absent both, fail
 * closed with an actionable message — never a fabricated turn.
 */
async function resolveEngine(
  engine: FlueInProcessEngine | undefined,
  entryModule: string | undefined,
): Promise<FlueInProcessEngine> {
  if (engine !== undefined) return engine;
  if (entryModule !== undefined) {
    // The selected-and-installed real leg: import the generated entry module (which imports
    // @flue/runtime) and adapt its createAgent() agent to one-turn runOnce/streamOnce (FR-011).
    return loadRealFlueEngine(entryModule);
  }
  throw new Error(
    "@ever-zero/plugin-runtime-flue: the in-process Flue engine is not available — it is loaded behind " +
      "the selected-and-installed boot path (`@flue/runtime`). Install @flue/runtime and boot " +
      "through the kernel so the staged agent entry module is resolved (FR-022 fail-closed).",
  );
}

/** A single shared in-process handle — the default Flue run mode is in-process. */
const FLUE_HANDLE: RuntimeHandle = Object.freeze({ kind: "in-process" });

/** Honest capabilities: request always; sessions/channels/schedules absent until those seams land. */
const FLUE_CAPABILITIES: RuntimeCapabilities = Object.freeze({
  request: true,
  sessions: notProvided("flue runtime: durable sessions not wired yet"),
  channels: notProvided("flue runtime: channels reachable-when-enabled only (CL-5)"),
  schedules: notProvided("flue runtime: schedules not wired yet"),
});

/**
 * Obtain the default `AgentProvider` from the (augmented) plugin context, or fail LOUDLY. A plugin
 * factory cannot resolve another provider through today's `PluginContext`; the kernel injects the
 * resolved default agent as `ctx.agent` / `ctx.boot.agent` (the runtime-native injection seam). When
 * neither is present we throw rather than fabricate one (which could bypass the policy gate).
 */
function agentFromContext(ctx: FlueRuntimeContext): AgentProvider {
  // The kernel injects the resolved default agent as `ctx.agent`/`ctx.boot.agent`; a creds-free test
  // booting `runtime: flue` may also thread it through the `runtime.flue` options block (the same
  // injection seam the engine rides — see engineFromContext). Prefer the kernel-injected agent.
  const fromOptions = ctx.options?.["agent"];
  const optionAgent =
    fromOptions !== null && typeof fromOptions === "object" ? (fromOptions as AgentProvider) : undefined;
  const agent = ctx.agent ?? ctx.boot?.agent ?? optionAgent;
  if (!agent) {
    throw new Error(
      "@ever-zero/plugin-runtime-flue: cannot build the Flue runtime — no default AgentProvider was " +
        "injected on the plugin context (expected `ctx.agent` or `ctx.boot.agent`). The runtime " +
        "uses the default agent for constrained AI tool-body codegen; a plugin factory cannot " +
        "resolve it through the current PluginContext. Wire the resolved default agent through boot.",
    );
  }
  return agent;
}

/**
 * Construct the Flue runtime from the injected context. Returns the REAL 035 `RuntimeProvider`:
 *   - `capabilities` honest (request only today);
 *   - `boot`/`attach`/`teardown` idempotent no-op-safe (the materialize + engine prep happen behind
 *     the selected-and-installed path; the offline tests drive the facet directly);
 *   - `requestFacet(h)` returns an `AgentProvider` over the in-process Flue engine (one turn / call);
 *   - `requiredArtifacts` is present (code-shaped) — it HANDS OFF production to 037, never generates.
 * Fails loud if no default agent is injected (never fabricates one).
 */
export function makeFlueRuntime(ctx: FlueRuntimeContext): RuntimeProvider {
  // Validate the agent injection eagerly (the runtime needs the default agent for AI codegen).
  agentFromContext(ctx);
  // Resolve the engine + staged entry module ONCE — from the top-level ctx OR the kernel options
  // block. A pre-injected stub engine wins (creds-free); else the real leg imports `entryModule`.
  const engine = engineFromContext(ctx);
  const entryModule = entryModuleFromContext(ctx);

  return {
    capabilities: FLUE_CAPABILITIES,

    // eslint-disable-next-line @typescript-eslint/require-await -- contract is async; prep is injected
    async boot(_c: RuntimeCtx): Promise<RuntimeHandle> {
      return FLUE_HANDLE;
    },
    // eslint-disable-next-line @typescript-eslint/require-await -- idempotent no-op (NFR-008)
    async attach(_h: RuntimeHandle): Promise<void> {
      // No active channels/schedules today (CL-5) — attach is a well-defined no-op.
    },
    // eslint-disable-next-line @typescript-eslint/require-await -- idempotent no-op (NFR-008)
    async teardown(_h: RuntimeHandle): Promise<void> {
      // The in-process engine is GC'd with the handle; teardown is safe to call once or twice.
    },

    requestFacet(_h: RuntimeHandle): AgentProvider {
      // LAZY facet (mirrors @ever-zero/plugin-runtime-eve): the kernel's RuntimeRegistry captures the facet
      // by calling requestFacet() at BOOT, so this must NOT throw when no engine is injected. The
      // FR-022 fail-closed error fires only on an actual generate()/stream() — never at boot. The
      // async resolver runs one of: a pre-injected stub engine (creds-free), the REAL @flue/runtime
      // load over the staged entry module (FR-011), or a fail-closed throw (FR-022) — resolved lazily.
      return makeAsyncLazyInProcessFacet(() => resolveEngine(engine, entryModule));
    },

    requiredArtifacts(_target: ArtifactTarget): RequiredArtifactsManifest {
      // Code-shaped: declare the artifacts the materialization layer must produce (hand-off only).
      return {
        target: { name: FLUE_TARGET },
        artifacts: [
          { path: "agents/support.ts", kind: "agent" },
          { path: "tools/search.ts", kind: "tool" },
        ],
      };
    },
  };
}

export type { RuntimeCtx, RuntimeHandle };
