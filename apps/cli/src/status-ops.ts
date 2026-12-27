/**
 * status-ops — assemble the LOCAL status `0 status` reports (FR-027). Read-only, creds-free.
 *
 * `0 status` previously returned `live: null` (the live query was deferred to M2). This module now
 * reports full LOCAL status — everything that needs no live credential is populated from the repo +
 * the boot result, with the live hosted leg honestly marked NOT-FETCHED when no token is wired:
 *
 *   - the REPO GATE: is this an Ever Zero repo, and its dir state;
 *   - the WIRED PLUGINS: the `plugins:` block of ever.yml;
 *   - the RESOLVED PROVIDERS: whether the kernel booted + whether an AgentProvider resolved (so the
 *     operator can see at a glance whether `0` is creds-free/offline or model-backed, Principle 8);
 *   - the COMMAND SURFACE: how many verbs the binary exposes + the registers — so another agent can
 *     discover what `0` can do (FR-030);
 *   - the TEACHING ENTRIES: the journal count;
 *   - the LINK: the hosted-project binding written locally (`0 link`).
 *
 * The LIVE deployment + alias (the hosted half) stays ENV-GATED: it needs the login token + a live
 * `DeployTarget`. When no live source is wired, `live` is reported as a NOT-FETCHED marker (honest:
 * the local status is complete; the hosted leg was not queried), never a fabricated value.
 */

import type { ResolvedRuntime } from "@ever-zero/kernel";
import type { AgentProvider } from "@ever-zero/core";
import type { DirState } from "./repo-context.js";
import type { EverYml } from "./ever-yml.js";
import { pluginsListOf } from "./ever-yml.js";
import { COMMAND_SURFACE } from "./command-surface.js";

/** The resolved-provider half of the status (what the kernel boot wired). */
export interface ProvidersStatus {
  /** true iff the kernel booted (false outside an Ever Zero repo / on a boot failure). */
  readonly booted: boolean;
  /**
   * true iff a REAL, model-backed AgentProvider resolved — false ⇒ creds-free/offline (Principle 8).
   * The deterministic offline FLOOR is NOT counted here (see {@link agentOffline}); only a configured
   * provider that does real inference flips this true, so the operator can tell the two apart.
   */
  readonly agent: boolean;
  /**
   * true when the bound Agent is the deterministic OFFLINE FLOOR (no real model configured). The
   * teaching family still works in this mode; it just renders deterministic dev output, not inference.
   */
  readonly agentOffline: boolean;
  /** the wired plugin package names (the ever.yml `plugins:` block). */
  readonly plugins: readonly string[];
}

/** The command-surface half of the status (what `0` can do — FR-030 discovery). */
export interface SurfaceStatus {
  /** total verbs/registers the binary exposes. */
  readonly verbs: number;
  /** the registers in play (verb | console). */
  readonly registers: readonly string[];
  /** the side-effect classes the surface spans. */
  readonly sideEffects: readonly string[];
}

/** The live deployment status (the env-gated hosted leg). */
export interface LiveStatus {
  /** the live deployment URL, when the hosted leg was queried; null otherwise. */
  readonly deployment: string | null;
  /** the live alias, when the hosted leg was queried; null otherwise. */
  readonly alias: string | null;
  /** how the live status was obtained: "queried" (a source was wired) | "not-fetched" (env-gated). */
  readonly source: "queried" | "not-fetched";
}

/** The full local status `0 status` reports. */
export interface StatusReport {
  readonly isEverRepo: boolean;
  readonly dirState: DirState;
  readonly providers: ProvidersStatus;
  readonly surface: SurfaceStatus;
  readonly link: { project?: string; target?: string } | null;
  readonly teachingEntries: number;
  /** the live deployment + alias (the env-gated hosted leg). */
  readonly live: LiveStatus;
}

/**
 * The source of the LIVE deployment + alias (the env-gated hosted leg). A wired source hits the hosted
 * project API and needs the login token — that one is the caller's to gate. When absent, `0 status`
 * reports the local status fully and marks `live` NOT-FETCHED (it does not fabricate a value).
 */
export interface LiveDeploymentSource {
  fetch(): Promise<{ deployment: string | null; alias: string | null }>;
}

/** The inputs `0 status` assembles its report from (the repo + the boot result + ever.yml). */
export interface StatusInputs {
  readonly isEverRepo: boolean;
  readonly dirState: DirState;
  readonly config: EverYml;
  readonly resolved: ResolvedRuntime | null;
  readonly agent: AgentProvider | null;
  /**
   * true when {@link agent} is the deterministic OFFLINE FLOOR (no real model configured). Defaults to
   * false (a non-null `agent` is treated as a real provider) so existing callers are unaffected.
   */
  readonly agentOffline?: boolean;
  readonly teachingEntries: number;
  /** the env-gated live source; when omitted the live leg is reported NOT-FETCHED. */
  readonly liveSource?: LiveDeploymentSource;
}

/** Summarize the static command surface (what `0` exposes — FR-030 discovery). */
export function summarizeSurface(): SurfaceStatus {
  const registers = [...new Set(COMMAND_SURFACE.map((v) => v.register))].sort();
  const sideEffects = [...new Set(COMMAND_SURFACE.map((v) => v.sideEffect))].sort();
  return { verbs: COMMAND_SURFACE.length, registers, sideEffects };
}

/**
 * ASSEMBLE the local status report. Everything creds-free is populated from the inputs; the live
 * deployment leg is queried ONLY when a {@link LiveDeploymentSource} is wired (env-gated), else marked
 * NOT-FETCHED. Read-only: this function never mutates anything.
 */
export async function assembleStatus(inputs: StatusInputs): Promise<StatusReport> {
  // The ONE installed-list reader (053): handles BOTH plugins: shapes — the historical name
  // array and the options-carrying map (plugins: { <name>: { options } }).
  const plugins = pluginsListOf(inputs.config);

  const agentOffline = inputs.agentOffline ?? false;
  const providers: ProvidersStatus = {
    booted: inputs.resolved !== null,
    // Only a REAL, model-backed provider flips `agent` true; the creds-free offline floor is reported
    // via `agentOffline` so a creds-free run is honestly distinguished from a model-backed one.
    agent: inputs.agent !== null && !agentOffline,
    agentOffline,
    plugins,
  };

  // The LIVE leg: query the hosted source when wired (env-gated); else honestly mark it not-fetched.
  let live: LiveStatus;
  if (inputs.liveSource) {
    const fetched = await inputs.liveSource.fetch();
    live = { deployment: fetched.deployment, alias: fetched.alias, source: "queried" };
  } else {
    live = { deployment: null, alias: null, source: "not-fetched" };
  }

  return {
    isEverRepo: inputs.isEverRepo,
    dirState: inputs.dirState,
    providers,
    surface: summarizeSurface(),
    link: inputs.config.link ?? null,
    teachingEntries: inputs.teachingEntries,
    live,
  };
}
