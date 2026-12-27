/**
 * @ever-zero/plugin-runtime-flue · contracts.ts — the VENDORED Flue-integration contract shapes.
 *
 * Package role (044-plugin-runtime-flue): this is the ONE opt-in integration plugin that runs a
 *   code-free Ever Zero data repo on the external OSS Flue agent-harness (`withastro/flue`, Apache-2.0,
 *   on pi-ai) through Flue's PUBLIC surface only. A Flue agent IS a TS module, so the integration is
 *   data->Flue-code transpile via the 037 generation layer, provided behind @ever-zero/core's real
 *   `AgentRuntimeRef` (035). This module vendors the spec contract's load-bearing shapes so tests +
 *   impl share ONE source and `src/` never reaches into `docs/specs/`.
 *
 * SPEC COPY IS AUTHORITATIVE: the authoritative contract is
 *   `docs/specs/044-plugin-runtime-flue/contracts/plugin-runtime-flue.ts`
 *   (+ `…/contracts/plugin-runtime-flue.schema.json`, vendored into `./config.ts`). This file and
 *   the spec copy MOVE TOGETHER; on any change, update both. The illustrative spec contract sketches
 *   an in-process `run`/`stream` pair on `FlueRuntime`; the SHIPPED runtime instead satisfies the
 *   REAL 035 `RuntimeProvider` surface (`boot`/`attach`/`teardown`/`requestFacet(h):AgentProvider`),
 *   where `requestFacet()` returns an `AgentProvider` whose `generate`/`stream` run ONE in-process
 *   Flue turn — so the contract's `run`/`stream` MAP ONTO that facet (correction #2). The plugin
 *   provides against `@ever-zero/core`'s `AgentRuntimeRef` (id `ever.runtime`) and mints NO new token
 *   (correction #3).
 *
 * Integration discipline (044 is an integration spec, the @ever-zero/deploy-vercel precedent): naming
 *   Flue here is intended; Ever Zero consumes ONLY Flue's published surface (`@flue/runtime` (+`/node`),
 *   the `flue` CLI, `@flue/sdk`) and NEVER vendors/forks a Flue internal. Opt-in only; the native
 *   Ever Zero runtime is the default (OSS-only defaults).
 *
 * FR/CON: FR-001 (run-mode), FR-003 (the runtime behind AgentRuntimeRef), FR-004 (the
 *   materialization target), FR-005 (least-privilege manifest), FR-007 (honest provisioning),
 *   FR-008 (the plugin object). Constitution P1/P2/P6/P8/P9/P10/P11. Interface-only — imports ONLY
 *   real @ever-zero/core seam types; no Flue type leaks here (NFR-003).
 */

import type {
  // The REAL 035 runtime seam (the request path is `requestFacet()`, NOT a `run`/`stream` pair).
  AgentRuntime,
  RuntimeCtx,
  RuntimeHandle,
  // The REAL 037 generation seam.
  MaterializationTarget,
  TargetContext,
  ArtifactManifest,
  BuiltArtifact,
  ValidationReport,
} from "@ever-zero/core";

// ---------------------------------------------------------------------------
// The target id + the ever.yml selection token forms (illustrative spec contract §1).
// Generic at the seam ("runtime:<name>"); concrete here because this IS the Flue plugin.
// ---------------------------------------------------------------------------

/** The materialization-target id for the Flue runtime (the 037 `TargetRef`). */
export const FLUE_TARGET = "runtime:flue" as const;
export type FlueTarget = typeof FLUE_TARGET;

/** The `ever.yml` token forms the host canonicalizes for selection (`providers.agent` / `runtime:`). */
export const FLUE_TOKENS = [
  "@ever-zero/plugin-runtime-flue",
  "ever-plugin-runtime-flue",
  "flue",
] as const;
export type FlueToken = (typeof FLUE_TOKENS)[number];

// ---------------------------------------------------------------------------
// FR-001 — the run-mode. Default in-process.
// ---------------------------------------------------------------------------

/**
 * How the materialized Flue agent runs:
 *   - `in-process` (DEFAULT): import the agent via `@flue/runtime` and run it in this process;
 *     `RuntimeHandle.kind === 'in-process'`.
 *   - `deploy`: build + deploy the materialized project with the `flue` CLI to a Flue target;
 *     once a URL exists this is a `service`-kind handle.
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
// Validated at runtime by config.ts (the vendored schema). Secrets BY NAME (P9).
// ---------------------------------------------------------------------------

export interface FlueRuntimeConfig {
  /** FR-001: how to run the materialized agent. Default `in-process`. */
  readonly mode?: FlueRunMode;
  /** FR-006: execution sandbox host. `ever` (DEFAULT, node:vm) | `runtime` (Flue's local()). */
  readonly sandbox?: "ever" | "runtime";
  /** FR-020: MCP backend. `ever` (DEFAULT, @ever-zero/plugin-proto-mcp) | `runtime` (Flue's MCP sdk). */
  readonly mcp?: "ever" | "runtime";
  /** FR-001: which Flue deploy target — used only when `mode: 'deploy'`. */
  readonly deployTarget?: FlueDeployTarget;
  /**
   * FR-007: cache-only (DEFAULT false) vs write the generated Flue `.ts` into the tree as a
   * CLEARLY-MARKED, reviewable generated artifact (never the source of truth — P1/P10).
   */
  readonly commit_generated?: boolean;
}

// ---------------------------------------------------------------------------
// FR-003 — the runtime behind @ever-zero/core's AgentRuntimeRef (035). The shipped runtime
// satisfies the REAL `RuntimeProvider`/`AgentRuntime` surface; the spec contract's
// `run`/`stream` map onto the `requestFacet()` AgentProvider (correction #2).
// ---------------------------------------------------------------------------

/**
 * The Flue runtime contract. `boot` materializes the project (037) then prepares the engine for the
 * selected mode; `requestFacet(h)` returns an `AgentProvider` whose `generate`/`stream` run ONE
 * in-process Flue turn (the illustrative spec `run`/`stream` map onto this facet). Output is ALWAYS
 * born `Untrusted<OutputPayload>` and clears the policy gate before projection (P6).
 *
 * It is the REAL 035 `AgentRuntime` (no widening, no narrowing) — aliased here so the plugin's
 * surface is self-documenting and tests can assert "FlueRuntime IS an AgentRuntime".
 */
export type FlueRuntimeContract = AgentRuntime;

export type { RuntimeCtx, RuntimeHandle };

// ---------------------------------------------------------------------------
// FR-004 — the materialization target (registered via the 037 surface).
// `declareManifest` is PURE over TargetContext (presence/shape, never fact bytes);
// `validate` invokes Flue's OWN validator (`flue build`) normalized to ValidationReport.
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
 * The Flue target contract. `declareManifest` returns the required-artifacts list for `FLUE_TARGET`;
 * `validate` invokes Flue's OWN validator (`flue build` via the `flue` CLI) normalized to the 037
 * `ValidationReport` — Ever Zero never reimplements Flue's validity rules (FR-004, FR-010). It is the
 * REAL 037 `MaterializationTarget`, narrowed to the Flue `id`.
 */
export interface FlueMaterializationTargetContract extends MaterializationTarget {
  readonly id: FlueTarget;
  declareManifest(ctx: TargetContext): ArtifactManifest;
  validate(
    built: readonly BuiltArtifact[],
    ctx: TargetContext,
  ): Promise<ValidationReport>;
}

// ---------------------------------------------------------------------------
// FR-007 — honest provisioning for env-gated legs (deploy / sdk). No fabricated URL.
// ---------------------------------------------------------------------------

/**
 * Typed status for the privileged legs. The in-process default needs none of this. When a credential
 * or base URL is missing, the call returns `pending` and NAMES the missing key — it NEVER invents a
 * deploy URL or a model result (P11; the @ever-zero/deploy-vercel pattern).
 */
export interface FlueProvisioning {
  readonly status: "provisioned" | "pending";
  readonly reason?: "creds-missing" | "deploy-not-run" | "deploy-failed";
  /** The exact secret/URL NAMES that were absent (when `pending`). */
  readonly missing?: readonly string[];
  /** Set ONLY when `provisioned`, and only from a real post-deploy value. */
  readonly baseUrl?: string;
}
