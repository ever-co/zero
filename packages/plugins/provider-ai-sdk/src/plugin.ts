/**
 * @ever-zero/provider-ai-sdk · plugin.ts — the manifest + `provides` wiring (FR-001, FR-010, FR-014,
 * data-model §7, contracts/ever-config.schema.json).
 *
 * `definePlugin(...)` PROVIDES the `AgentProviderRef` token with `AiSdkAgent`, so the kernel
 * resolves this as the DEFAULT AgentProvider with no `agent:` block required for resolution
 * (FR-001). Exactly one AgentProvider wins per environment; selecting a different one by token
 * replaces this with NO edit to this plugin or @ever-zero/core (FR-010, NFR-004). The least-privilege
 * `needs` (gateway host + the named secret) is declared so the kernel grants only those (FR-009).
 *
 * Naming carries NO "model" — the token is `AgentProviderRef`, the package is `provider-ai-sdk`,
 * the impl is `AiSdkAgent` (FR-014). The model is an `ever.yml` `agent.model` FIELD.
 *
 * TODO(C1 — spec Clarification 1): whether a built-in default provider/model ships (so the
 *   `agent:` block is optional) vs. BYO before the first synthesis request. Routed to Governance.
 * TODO(T031): the kernel threads the granted secret handle + parsed config through PluginContext
 *   at boot; until that capability surface lands in @ever-zero/plugin, the factory reads them off an
 *   augmented context (see `agentDepsFromContext`) and falls back to ambient resolution.
 */

import { definePlugin } from "@ever-zero/plugin";
import type { ProviderRegistration, PluginContext } from "@ever-zero/plugin";
import { AgentProviderRef } from "./tokens.js";
import type { PolicyGateHook } from "./tokens.js";
import { AiSdkAgent, type AgentDeps } from "./agent.js";
import { MaybeOfflineAgent, type AgentMode } from "./maybe-offline.js";
import type { OfflineAgentDeps } from "./offline.js";
import { parseAgentConfig, type AgentConfig, PROVIDER_ID } from "./config.js";
import { needsFor, GATEWAY_HOST, type SecretHandle, type AgentNeeds } from "./secrets.js";
import type { SpanSink, AgentGenerateContext } from "./trace.js";

/** This package's name — no "model" in it (FR-014). */
export const PLUGIN_NAME = "@ever-zero/provider-ai-sdk";

/**
 * The boot-time surface the kernel supplies to the provider factory: the parsed `agent:` config,
 * the granted by-name secret handle, and (optionally) the host's OTel span opener. Mirrors what
 * T031 will thread through `PluginContext`; modeled here so the factory is typed end-to-end.
 */
export interface AgentBootContext {
  /** Raw `ever.yml` `agent:` block (parsed + validated here). */
  agent?: unknown;
  /**
   * The kernel threads the FULL parsed `ever.yml` here (it builds a least-privilege `PluginContext`
   * whose `config` is the merged config, NOT a top-level `agent`). So at real kernel boot the agent
   * block lives at `config.agent`, while direct/test callers pass `agent` instead. {@link resolveAgentBlock}
   * reads whichever is present. Without this the kernel path always saw `agent === undefined` and every
   * session silently fell back to the provider's DEFAULT model, ignoring the operator's `agent.model`.
   */
  config?: unknown;
  /** The kernel-granted, by-name secret handle (scoped to the declared `secretRef`). */
  secret?: SecretHandle;
  /** Optional OTel span opener backed by the pipeline's tracer (nests under req.trace). */
  startSpan?: (name: "agent.generate", context: AgentGenerateContext) => SpanSink;
  /**
   * The §58 policy-before-execution gate (016-policy-gate) the kernel injects so every render-time
   * tool/skill/memory access clears it BEFORE execution (027-agentic-primitives FR-014). When the
   * kernel has not wired 016, the adapter falls back to an allow-all gate (tests/conformance only;
   * a deny degrades rather than bypasses — FR-021).
   */
  gate?: PolicyGateHook;
  /**
   * OPTIONAL override for how a repair re-prompt is framed (see {@link AgentDeps.frameRepairPrompt}).
   * Threaded straight through to the Agent; when absent the adapter's default framing is used.
   */
  frameRepairPrompt?: AgentDeps["frameRepairPrompt"];
  /**
   * OPTIONAL explicit selection mode for the credential-aware Agent (defaults to `"auto"`): force
   * `"online"` (always the real AI SDK path) or `"offline"` (always the deterministic dev path), or
   * `"auto"` to decide from credential presence. When unset, `"auto"` is used and the
   * `EVER_AGENT_OFFLINE` env var is consulted as a secondary override (see {@link MaybeOfflineAgent}).
   */
  mode?: AgentMode;
  /**
   * OPTIONAL deps forwarded to the deterministic OFFLINE Agent when the offline path is taken (e.g.
   * a host fixture `synthesize`). Inert for a credentialed deployment (the real path is used).
   */
  offline?: Partial<OfflineAgentDeps>;
}

/** A by-name secret handle that always denies — the safe default before the kernel grants one. */
function denyingSecret(name: string): SecretHandle {
  return { name, async resolve() { return undefined; } };
}

/**
 * Resolve the raw `ever.yml` `agent:` block from a boot context, bridging the two shapes a caller may
 * pass: the real kernel threads the merged config at `ctx.config` (so the block is `ctx.config.agent`),
 * while direct/test construction passes `ctx.agent`. Prefer the explicit `ctx.agent` (tests), then fall
 * back to `ctx.config.agent` (kernel boot). Returns `undefined` only when neither is present (callers
 * then apply {@link defaultAgentBlock}). This is the seam whose absence made the kernel path alway see
 * `ctx.agent === undefined` → silently use the DEFAULT model and ignore the operator's `agent.model`.
 */
export function resolveAgentBlock(ctx: AgentBootContext | undefined): unknown {
  if (ctx?.agent !== undefined) return ctx.agent;
  const cfg = ctx?.config as { agent?: unknown } | undefined;
  return cfg?.agent;
}

/**
 * Resolve the boot dependencies for the Agent from the (augmented) plugin context. Parses the
 * `agent:` block per the config schema and binds the granted secret handle. When the kernel has
 * not yet threaded these (pre-T031), it falls back to a denying secret + an env-driven config so
 * the adapter is constructible; a real synthesis request then surfaces a clear secret/config error.
 */
export function agentDepsFromContext(ctx: AgentBootContext): AgentDeps {
  const config: AgentConfig = parseAgentConfig(resolveAgentBlock(ctx) ?? defaultAgentBlock());
  const secret = ctx.secret ?? denyingSecret(config.secretRef);
  return {
    config,
    secret,
    ...(ctx.startSpan ? { startSpan: ctx.startSpan } : {}),
    // The §58 gate (016) every render-time primitive access clears; allow-all only when unwired.
    ...(ctx.gate ? { gate: ctx.gate } : {}),
    // Optional repair-prompt framing override (defaults to the adapter's framing when unset).
    ...(ctx.frameRepairPrompt ? { frameRepairPrompt: ctx.frameRepairPrompt } : {}),
  };
}

/**
 * Resolve the boot deps for the credential-aware {@link MaybeOfflineAgent} from the plugin context:
 * the real {@link AgentDeps} (above) plus the optional offline mode + offline-only overrides. This
 * is what the default `provides` impl constructs so a creds-free checkout still renders end-to-end
 * (the deterministic offline path), while a credentialed deployment uses the real AI SDK path
 * UNCHANGED. Additive — `agentDepsFromContext` stays exactly as before for any direct caller.
 */
export function maybeOfflineDepsFromContext(ctx: AgentBootContext): import("./maybe-offline.js").MaybeOfflineDeps {
  return {
    ...agentDepsFromContext(ctx),
    ...(ctx.mode ? { mode: ctx.mode } : {}),
    ...(ctx.offline ? { offline: ctx.offline } : {}),
  };
}

/**
 * A provisional default `agent:` block so the plugin is constructible with zero `ever.yml` wiring
 * for resolution (FR-001). It pins NO usable default model — `secretRef` names the gateway key and
 * `model` MUST be set by the developer before the first synthesis request.
 * TODO(C1): replace with a shipped default once Governance decides (research.md C1).
 */
function defaultAgentBlock(): unknown {
  return {
    provider: PROVIDER_ID,
    model: { vendor: "anthropic", name: "claude-sonnet-4-5" }, // TODO(C1): provisional, not mandated
    secretRef: "AI_GATEWAY_API_KEY",
  };
}

/** The least-privilege resource needs the manifest declares (gateway host + the named secret). */
export function declaredNeeds(ctx?: AgentBootContext): AgentNeeds {
  const config = parseAgentConfig(resolveAgentBlock(ctx) ?? defaultAgentBlock());
  return needsFor(config);
}

/**
 * The single `provides` entry: the AgentProvider token → the credential-aware {@link MaybeOfflineAgent}
 * (one winner, §32). It delegates to the real {@link AiSdkAgent} when a gateway credential is present
 * (UNCHANGED behavior) and to the deterministic {@link OfflineAgent} when none is — so the framework
 * is demoable CREDS-FREE while a credentialed deployment is byte-identical to before (additive).
 */
export const agentProvider: ProviderRegistration = {
  ref: AgentProviderRef,
  // The registry passes the (least-privilege) plugin context; we build deps + the Agent from it.
  impl: (ctx: PluginContext) => new MaybeOfflineAgent(maybeOfflineDepsFromContext(ctx as AgentBootContext)),
  lifetime: "singleton", // resolved ONCE at boot; the request path never re-decides (§75.3)
};

/**
 * The plugin value. `provides` the AgentProvider token (default winner, FR-001); the manifest
 * `needs` (gateway host + named secret) is declared in package.json `ever` and surfaced here for
 * the kernel's grant check (FR-009, NFR-005).
 */
export const plugin = definePlugin({
  name: PLUGIN_NAME,
  provides: [agentProvider],
});

/** The gateway host the plugin egresses to — the only network `need` (hosted-first, FR-006). */
export { GATEWAY_HOST };
