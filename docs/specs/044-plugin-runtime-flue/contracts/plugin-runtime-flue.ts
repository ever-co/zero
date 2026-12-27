/**
 * Contract: Runtime provider — Flue (`@ever-zero/plugin-runtime-flue`).
 *
 * Feature: 044-plugin-runtime-flue. An OPT-IN plugin that integrates Flue —
 *   the Astro team's open-source, Apache-2.0 "agent-harness framework" (`withastro/flue`,
 *   `@flue/runtime`, built on `@earendil-works/pi-agent-core` + `@earendil-works/pi-ai`, HTTP
 *   via Hono) — as an Ever Zero runtime behind `AgentRuntimeRef` (feature 035). A Flue agent IS a
 *   TypeScript module (`createAgent(() => ({...}))`), so the integration is data -> Flue-code
 *   transpile via the generation layer (feature 037): DETERMINISTIC templating for the agent
 *   entry / model / instructions / MCP / sandbox / schedules, CONSTRAINED AI generation for
 *   tool *bodies*, and BYTE-FOR-BYTE copy for Agent-Skills `SKILL.md`. The materialized agent
 *   runs IN-PROCESS via `@flue/runtime` by default; `deploy` (via the `flue` CLI) and `sdk`
 *   (via `@flue/sdk`) are opt-in run-modes.
 *
 * Integration discipline (this is the dedicated Flue-integration plugin, so naming Flue is
 *   intended — the `@ever-zero/deploy-vercel` precedent): Ever Zero consumes ONLY Flue's published
 *   surface — `@flue/runtime` (+`/node`), the `flue` CLI (`@flue/cli`), `@flue/sdk` — and
 *   NEVER vendors, forks, or imports a Flue internal. The L2 eval-gate validator is Flue's OWN
 *   `flue build`. Flue is presented as an external OSS project Ever Zero integrates, never one it
 *   imitates or derives from. Opt-in only; the native Ever Zero runtime is the default (OSS-only
 *   defaults) — selecting Flue must never be forced and never pulls pi-ai/Hono unless chosen.
 *
 * 
 *
 * Constitution: P1 (facts, never code — generated Flue `.ts` is a build artifact, never a fact),
 *   P2 (the Agent is the request handler; the runtime is a swappable field), P3 (deterministic
 *   output — AI tool bodies pinned by seed), P4 (cache-first; the runtime is reached only on a
 *   miss), P6 (sandboxed; the policy gate clears `Untrusted` before anything runs), P8
 *   (everything swappable — "the agent framework" sits behind a typed, token-selected seam),
 *   P9 (selected by token in `ever.yml`, least-privilege manifest, secrets by name), P10
 *   (committed artifacts reviewable & reversible), P12 (TypeScript-first; do not take on
 *   orchestration scope Ever Zero cannot ground).
 *
 * LOAD-BEARING INVARIANT: a Flue agent is materialized FROM FACTS, never authored as a fact —
 *   the generated `agents/*.ts` and `tools/*.ts` are build artifacts that are produced ONLY
 *   because the opt-in `providers.agent: flue` target was selected, are born `Untrusted` and
 *   MUST clear BOTH the eval gate (typecheck -> Flue's own `flue build` [-> golden before
 *   commit]) AND the policy gate before they are run, cached-as-good, or committed, are keyed
 *   and replayed on `(target="runtime:flue", dataVersion, seed)` so the hot path never
 *   regenerates, and NEVER overwrite a user-authored file. The default `in-process` run yields
 *   `run`/`stream` IDENTICAL to `AgentProvider.generate`/`stream`, so the v1 attach is a strict
 *   subset of the v2 runtime. Flue is reached only through its published packages; no Flue code
 *   is vendored or forked, and the runtime binds only when its token AND its plugin are both
 *   present (no silent fallback to a foreign/commercial dependency).
 *
 * Illustrative TypeScript, not an implementation. Names are indicative; the shipped plugin
 * lives in `packages/plugins/plugin-runtime-flue/` and binds via `definePlugin` + `provides`
 * against the real `AgentRuntimeRef` / `MaterializationProviderRef` tokens. Code lines kept to
 * a reasonable length.
 */

import type {
  // feature 035 — the runtime seam (proposed).
  AgentRuntime,
  RuntimeCtx,
  RuntimeHandle,
  SessionStore,
  ChannelBinding,
  ScheduleBinding,
  CapabilityManifest,
  // feature 037 — the generation layer (proposed).
  MaterializationTarget,
  TargetContext,
  ArtifactManifest,
  ArtifactDescriptor,
  // real @ever-zero/core / @ever-zero/plugin types.
  Prompt,
  GenOpts,
  Output, // = Untrusted<OutputPayload>
  Delta,
  ProviderRef,
  EverPlugin,
} from "@ever-zero/core";

// ---------------------------------------------------------------------------
// The target id this plugin registers against MaterializationProviderRef.
// Generic at the seam ("runtime:<name>"); concrete here because this IS the
// Flue plugin. The seam itself never hard-codes a product (see feature 037).
// ---------------------------------------------------------------------------

/** The materialization-target id for the Flue runtime. */
export const FLUE_TARGET = "runtime:flue" as const;
export type FlueTarget = typeof FLUE_TARGET;

/** The ever.yml token forms the kernel matches for selection (`providers.agent`). */
export const FLUE_TOKENS = [
  "@ever-zero/plugin-runtime-flue",
  "ever-plugin-runtime-flue",
  "flue",
] as const;

// ---------------------------------------------------------------------------
// FR-001 — the run-mode. Default in-process.
// ---------------------------------------------------------------------------

/**
 * How the materialized Flue agent runs:
 *   - `in-process` (DEFAULT): import the agent via `@flue/runtime` and run it in this process —
 *     the cleanest "transpile, then run"; `RuntimeHandle.kind === 'in-process'`.
 *   - `deploy`: build + deploy the materialized project with the `flue` CLI (`@flue/cli`) to a
 *     Flue target; once a URL exists this is a `service`-kind handle.
 *   - `sdk`: drive an already-deployed agent as a client via `@flue/sdk` (`service`-kind).
 */
export type FlueRunMode = "in-process" | "deploy" | "sdk";

/** The Flue deploy targets (used only when `mode: 'deploy'`). From the Flue README. */
export type FlueDeployTarget =
  | "node"
  | "cloudflare"
  | "github-actions"
  | "gitlab-ci"
  | "daytona"
  | "render";

// ---------------------------------------------------------------------------
// FR-002 — the ever.yml `runtime.flue` options block (declarative; all optional).
// Validated at runtime by plugin-runtime-flue.schema.json. Secrets by NAME (P9).
// ---------------------------------------------------------------------------

export interface FlueRuntimeConfig {
  /** FR-001: how to run the materialized agent. Default `in-process`. */
  readonly mode?: FlueRunMode;
  /** FR-006: execution sandbox host. `ever` (DEFAULT, node:vm) | `runtime` (Flue's local()). */
  readonly sandbox?: "ever" | "runtime";
  /** FR-020: MCP backend. `ever` (DEFAULT, @ever-zero/proto-mcp) | `runtime` (Flue's MCP sdk). */
  readonly mcp?: "ever" | "runtime";
  /** FR-001: which Flue deploy target — used only when `mode: 'deploy'`. */
  readonly deployTarget?: FlueDeployTarget;
  /**
   * FR-007: cache-only (DEFAULT false) vs write the generated Flue `.ts` into the tree as
   * a CLEARLY-MARKED, reviewable generated artifact (never the source of truth — P1/P10).
   */
  readonly commit_generated?: boolean;
}

// ---------------------------------------------------------------------------
// FR-003 — the runtime implementation (behind AgentRuntimeRef, feature 035).
// In-process `run`/`stream` MIRROR AgentProvider.generate/stream exactly.
// ---------------------------------------------------------------------------

/**
 * The Flue runtime. `boot` materializes the project (feature 037), then loads `@flue/runtime`
 * (in-process), resolves a base URL (sdk), or builds via the `flue` CLI (deploy). Output is
 * ALWAYS born `Untrusted<OutputPayload>` and clears the policy gate before projection (P6).
 */
export interface FlueRuntime extends AgentRuntime {
  /** Materialize (037) + prepare the engine for the selected mode. (FR-003) */
  boot(ctx: RuntimeCtx): Promise<RuntimeHandle>;
  /** Wire Flue Channels + schedules onto a booted handle. (FR-008) */
  attach(h: RuntimeHandle): Promise<void>;
  /** One grounded prompt -> one plan; IDENTICAL to `AgentProvider.generate`. (FR-003) */
  run(p: Prompt, o?: GenOpts): Promise<Output>;
  /** Streaming counterpart; IDENTICAL to `AgentProvider.stream`. (FR-003) */
  stream(p: Prompt, o?: GenOpts): AsyncIterable<Delta>;
  /** Tear down the in-process agent / close the SDK client. (FR-003) */
  dispose(h: RuntimeHandle): Promise<void>;

  /** Mapped to Flue's session / durable-execution model when present. (FR-009) */
  sessions?: SessionStore;
  /** Flue Channels (Slack/Teams/Discord/GitHub) surfaced for the channel seam. (FR-008) */
  channels?: readonly ChannelBinding[];
  /** Scheduled turns, if declared in facts. (FR-008) */
  schedules?: readonly ScheduleBinding[];
}

// ---------------------------------------------------------------------------
// FR-004 — the materialization target (registered against MaterializationProviderRef).
// `declareManifest` is PURE over TargetContext (presence/shape, never fact bytes).
// ---------------------------------------------------------------------------

/** The Flue artifact kinds (a subset of feature-037 `ArtifactKind`). */
export type FlueArtifactKind =
  | "agent-entry" // agents/<name>.ts — createAgent(() => ({...}))  [deterministic]
  | "tool-module" // tools/<name>.ts  — typed signature (det) + body (ai) | user copy
  | "skill-copy" // skills/<name>/SKILL.md — Agent-Skills, copied VERBATIM
  | "sandbox-module" // sandbox selection (inline)               [deterministic]
  | "connection-module" // MCP/connection wiring (inline)        [deterministic]
  | "schedule-module" // scheduled-task wiring                    [deterministic]
  | "route-handler"; // optional `export const route` (Hono)      [deterministic]

/**
 * The Flue target. `declareManifest` returns the required-artifacts list for `FLUE_TARGET`;
 * `validate` invokes Flue's OWN validator (`flue build` via `@flue/cli`) — Ever Zero never
 * reimplements Flue's validity rules (modularity-first). (FR-004, FR-010)
 */
export interface FlueMaterializationTarget extends MaterializationTarget {
  readonly id: FlueTarget;
  /** STEP 1 — pure over `TargetContext`: agents/tools/skills/sandbox/MCP/schedules manifest. */
  declareManifest(ctx: TargetContext): ArtifactManifest;
  /** STEP 4 (L2) — `flue build` over the materialized tree; verbatim diagnostics on failure. */
  validate(
    built: readonly { descriptor: ArtifactDescriptor; bytes: Uint8Array }[],
    ctx: TargetContext,
  ): Promise<{ ok: boolean; diagnostics: string }>;
}

// ---------------------------------------------------------------------------
// FR-005 — least-privilege capability manifest (feature 035 `CapabilityManifest`).
// Allow-list, not deny-list; every field defaults to the most-restricted set (P9).
// ---------------------------------------------------------------------------

/**
 * Illustrative manifest the plugin declares; the kernel enforces it at `resolve`. pi-ai/Hono
 * and the model host are engaged ONLY because Flue was selected — never in the native default.
 */
export declare const FLUE_NEEDS: CapabilityManifest;
// e.g. {
//   network: [ /* the model host pi-ai routes to; for deploy/sdk, the Flue target/agent host */ ],
//   secrets: [ /* "ANTHROPIC_API_KEY" (model); for deploy, the flue target token NAME */ ],
//   filesystem: [ { path: ".ever-build/flue", mode: "rw" } ], // gitignored build cache only
//   sandbox: /* Ever Zero ServerSandbox (node:vm) by default; Flue's local() only if sandbox: "runtime" */
// };

// ---------------------------------------------------------------------------
// FR-007 — honest provisioning for env-gated legs (deploy / sdk). No fabricated URL.
// ---------------------------------------------------------------------------

/**
 * Typed status for the privileged legs. The in-process default needs none of this. When a
 * credential or base URL is missing, the call returns `pending` and NAMES the missing key —
 * it NEVER invents a deploy URL or a model result (P11; the `@ever-zero/deploy-vercel` pattern).
 */
export interface FlueProvisioning {
  readonly status: "provisioned" | "pending";
  readonly reason?: "creds-missing" | "deploy-not-run" | "deploy-failed";
  /** The exact secret/URL NAMES that were absent (when `pending`). */
  readonly missing?: readonly string[];
  /** Set ONLY when `provisioned`, and only from a real post-deploy value. */
  readonly baseUrl?: string;
}

// ---------------------------------------------------------------------------
// FR-008 — the plugin object (definePlugin) — selection-driven, apply-scoped.
// ---------------------------------------------------------------------------

/**
 * The shape `definePlugin(...)` returns. `apply` makes the plugin a no-op unless Flue is the
 * selected agent runtime; `provides` binds `FlueRuntime` behind `AgentRuntimeRef` and registers
 * `FlueMaterializationTarget` against `MaterializationProviderRef`. (FR-008)
 */
export interface FlueRuntimePlugin extends EverPlugin {
  readonly name: "@ever-zero/plugin-runtime-flue";
}

/**
 * Illustrative factory. The real export is `default` = `definePlugin({...})`; this sketch shows
 * the binding intent only (the kernel resolves `provides` once at boot).
 */
export declare function fluePlugin(
  cfg?: FlueRuntimeConfig,
): FlueRuntimePlugin;

// ---------------------------------------------------------------------------
// Token reference (PROPOSED) — the plugin binds against the feature-035 seam.
// It mints NO new token of its own: `AgentRuntimeRef` is the socket; `flue` is
// just the selected value of `providers.agent`. (P8, P9)
// ---------------------------------------------------------------------------

/**
 *   import { AgentRuntimeRef } from '@ever-zero/plugin';            // feature 035 (proposed)
 *   import { MaterializationProviderRef } from '@ever-zero/plugin'; // feature 037 (proposed)
 *   export default definePlugin({
 *     name: '@ever-zero/plugin-runtime-flue',
 *     apply: (cfg) => cfg.providers?.agent === 'flue',         // opt-in; native is the default
 *     provides: [{ ref: AgentRuntimeRef, impl: (ctx) => new FlueRuntimeImpl(ctx) }],
 *     register(reg) {
 *       // register the FlueMaterializationTarget against the materialization provider.
 *     },
 *   });
 */
export declare const AgentRuntimeRef: ProviderRef<AgentRuntime>;
