/**
 * local-ai-offer — the bare-`0` STARTUP OFFER that makes the console "just work" for someone who never
 * configured an API key: DETECT a local AI provider they already have (a running Ollama/vLLM/LM Studio
 * server, or an installed Claude Code / Codex CLI) and OFFER to install and configure it for the project, instead of
 * silently dropping to the deterministic offline echo ("how does it connect to a model if I
 * never set any API keys?" gap).
 *
 * This module owns the OFFER decision + the ever.yml wiring + the in-process LIVE re-resolve. It is
 * pulled out of `bare.ts` so every leg is INJECTABLE (detection results, the confirm prompt, the
 * ever.yml reader/writer, the install path, the re-resolve) and the whole flow is unit-testable with
 * ZERO network/process — creds-free + deterministic.
 *
 * INVARIANTS (Constitution):
 *   - Only ever runs when the resolved agent is the OFFLINE FLOOR AND no explicit `agent:`/provider is
 *     configured AND stdin/stdout are a TTY (a non-interactive run is never prompted — `promptYesNo`
 *     returns the default without reading).
 *   - ever.yml is edited as a REVIEWABLE DATA DIFF (Principle 1) via the existing helpers; secrets stay
 *     by name (none are needed here — a local provider needs no Ever Zero credential, Principle 9).
 *   - FAIL-SAFE: any detection / wiring / re-resolve error NEVER blocks the console launch — the worst
 *     case is the unchanged offline session.
 */

import type { CommandContext } from "./kernel-bridge.js";
import {
  readEverYml,
  writeEverYml,
  pluginsListOf,
  withPlugin,
  setDeep,
  type EverYml,
} from "./ever-yml.js";
import {
  detectLocalProviders,
  type DetectionDeps,
  type LocalProviderCandidate,
} from "./local-detection.js";
import { promptYesNo, type PromptDeps } from "./prompts.js";
import { installResolvedPlugin, type PluginInstallOutcome } from "./install-plugin.js";
import { resolvePluginPackage } from "./package-name.js";

/** The provider plugin a SERVER candidate is wired through (the OpenAI-compatible local provider). */
export const SERVER_PROVIDER_PACKAGE = "@ever-zero/provider-ai-local";
/** The catalog alias `0 add` uses for the local server provider. */
export const SERVER_PROVIDER_ALIAS = "provider-ai-local";
/** The env var `@ever-zero/provider-ai-local` reads to route the IN-PROCESS session at the detected server. */
export const SERVER_BASE_URL_ENV = "EVER_LOCAL_AI_BASE_URL";
/** A sensible default Ollama-style model name written into ever.yml (the user may need to `ollama pull`). */
export const DEFAULT_SERVER_MODEL = { vendor: "ollama", name: "llama3.1" } as const;

/** Outcome of the offer — what (if anything) was wired, and whether the session went live in-process. */
export interface OfferOutcome {
  /** The candidate that was offered (the top-ranked detected provider), or null if none was detected. */
  readonly candidate: LocalProviderCandidate | null;
  /** Whether the user ACCEPTED the offer (false on decline / non-TTY default / no candidate). */
  readonly accepted: boolean;
  /** Whether ever.yml was actually wired (the reviewable data diff landed). */
  readonly wired: boolean;
  /** Whether THIS session went live in-process (the re-resolved agent is no longer the offline floor). */
  readonly live: boolean;
  /** The (possibly re-resolved) context the console should launch against. */
  readonly ctx: CommandContext;
  /** A short, human-readable line describing what happened (printed by `bare.ts`). null = stay quiet. */
  readonly message: string | null;
}

/** Injectable seams so the whole offer is testable with no real IO. Each defaults to the real impl. */
export interface OfferDeps {
  /** Detection seam (defaults to the real {@link detectLocalProviders}). */
  readonly detect?: (deps?: DetectionDeps) => Promise<LocalProviderCandidate[]>;
  /** The yes/no confirm (defaults to the real {@link promptYesNo} over the terminal). */
  readonly confirm?: (message: string, defaultYes: boolean) => Promise<boolean>;
  /** Read ever.yml (defaults to the real {@link readEverYml}). */
  readonly readYml?: (cwd: string) => Promise<EverYml>;
  /** Write ever.yml as a reviewable diff (defaults to the real {@link writeEverYml}). */
  readonly writeYml?: (cwd: string, doc: EverYml) => Promise<string>;
  /** Install the candidate package. The offer owns the single configuration write. */
  readonly install?: (cwd: string, name: string) => Promise<PluginInstallOutcome>;
  /** Re-resolve the context after wiring (defaults to a fresh `makeContext`). */
  readonly reResolve?: (ctx: CommandContext) => Promise<CommandContext>;
  /** A scoped env map to mutate for the in-process session (defaults to `process.env`). */
  readonly env?: NodeJS.ProcessEnv;
  /** A logger for the offer's own lines (defaults to the context's `log`). */
  readonly log?: (line: string) => void;
  /** Forwarded to detection (probe/hasCommand/timeout) — tests inject fakes here. */
  readonly detection?: DetectionDeps;
  /** Forwarded to the prompt (input/output streams) — tests inject fake TTY streams here. */
  readonly prompt?: PromptDeps;
}

/**
 * Whether the offer should run AT ALL for this context. It runs ONLY when:
 *   - the resolved agent is the deterministic OFFLINE FLOOR (no real model resolved), AND
 *   - the ever.yml has NO explicit agent selection — neither an `agent:` block with a `provider`/`model`
 *     nor a `provider-ai-*` plugin already wired — so we never override a deliberate configuration.
 *
 * (TTY-gating is handled by the prompt itself — non-TTY returns the default without reading — but the
 * caller may also pre-gate on a TTY to skip the work entirely.)
 */
export function shouldOfferLocalAi(ctx: CommandContext): boolean {
  if (!ctx.agentOffline) return false; // a real model resolved — never offer.
  return !hasExplicitAgentConfig(ctx.config);
}

/** True when ever.yml already deliberately selects/configures an agent provider (we then stay hands-off). */
export function hasExplicitAgentConfig(config: EverYml): boolean {
  const agent = (config as { agent?: unknown }).agent;
  if (typeof agent === "string" && agent.trim().length > 0) return true;
  if (agent !== null && typeof agent === "object") {
    const a = agent as Record<string, unknown>;
    // An `agent:` block that names a provider or a model is an explicit choice.
    if (typeof a.provider === "string" && a.provider.trim().length > 0) return true;
    if (a.model !== undefined && a.model !== null) return true;
  }
  // A `provider-ai-*` plugin already wired is also an explicit choice.
  return config.plugins != null && pluginsListOf(config).some((p) => /provider-(ai-|claude-code|codex)/.test(p));
}

/** The offer message for a candidate (the caller adds nothing — this is the full prompt line). */
export function offerMessage(candidate: LocalProviderCandidate): string {
  if (candidate.kind === "server") {
    return `Detected ${candidate.label} running locally (${candidate.baseUrl}). Install its provider and update ever.yml? [y/N] `;
  }
  return `Found ${candidate.label} installed. Install its provider and update ever.yml? [y/N] `;
}

/**
 * Run the bare-`0` local-AI offer. Detects local providers; if any exist, offers the TOP one; on accept,
 * installs the provider plugin, writes ever.yml once and tries an in-process LIVE
 * re-resolve so THIS session goes live without a restart. On decline / no candidate / non-TTY, returns
 * the unchanged context (the offline session continues). NEVER throws — every failure degrades to the
 * offline session.
 */
export async function offerLocalAi(ctx: CommandContext, deps: OfferDeps = {}): Promise<OfferOutcome> {
  const detect = deps.detect ?? detectLocalProviders;
  const log = deps.log ?? ctx.log;
  const none = (message: string | null = null): OfferOutcome => ({
    candidate: null,
    accepted: false,
    wired: false,
    live: false,
    ctx,
    message,
  });

  // An explicitly offline session must not probe for a provider or offer to install one.
  const offline = (deps.env ?? process.env)["EVER_AGENT_OFFLINE"]?.trim().toLowerCase();
  if (offline === "1" || offline === "true" || offline === "yes" || offline === "on") return none();

  // 1) DETECT — fail-safe: a detection error never blocks the console.
  let candidates: LocalProviderCandidate[];
  try {
    candidates = await detect(deps.detection);
  } catch {
    return none();
  }
  const candidate = candidates[0];
  if (candidate === undefined) return none();

  // 2) OFFER the top candidate (non-TTY ⇒ the prompt returns the default without reading).
  const confirm =
    deps.confirm ??
    ((message: string, defaultYes: boolean) =>
      promptYesNo(message, { defaultYes, ...(deps.prompt ?? {}) }));
  let accepted: boolean;
  try {
    accepted = await confirm(offerMessage(candidate), false);
  } catch {
    return none();
  }
  if (!accepted) {
    return {
      candidate,
      accepted: false,
      wired: false,
      live: false,
      ctx,
      message: "No problem — you can set this up later (`0 add <provider>`).",
    };
  }

  // 3) Install before selecting the provider. A failed install must not trigger a restart.
  try {
    const alias = candidate.kind === "server" ? SERVER_PROVIDER_ALIAS : candidate.providerAlias;
    const outcome = deps.install
      ? await deps.install(ctx.cwd, alias)
      : await installResolvedPlugin(ctx.cwd, resolvePluginPackage(alias));
    if (outcome.install.status !== "installed") {
      const message = `Could not install ${outcome.package}. Staying offline. Retry with \`0 add ${alias}\`.`;
      log(message);
      return { candidate, accepted: true, wired: false, live: false, ctx, message };
    }

    const read = deps.readYml ?? readEverYml;
    const write = deps.writeYml ?? writeEverYml;
    let doc = withPlugin(await read(ctx.cwd), outcome.package);
    doc = setDeep(doc, "agent.provider", alias);
    let modelHint = "";
    if (candidate.kind === "server") {
      doc = setDeep(doc, "agent.local.baseURL", candidate.baseUrl);
      doc = setDeep(doc, "agent.local.enabled", true);
      doc = setDeep(doc, "agent.model", { ...DEFAULT_SERVER_MODEL });
      modelHint = ` (model ${DEFAULT_SERVER_MODEL.vendor}/${DEFAULT_SERVER_MODEL.name} — you may need to \`ollama pull ${DEFAULT_SERVER_MODEL.name}\`).`;
    }
    await write(ctx.cwd, doc);
    if (candidate.kind === "server") (deps.env ?? process.env)[SERVER_BASE_URL_ENV] = candidate.baseUrl;

    // 4) RE-RESOLVE so THIS session goes live without a restart (PREFER live re-resolve).
    const reResolve = deps.reResolve ?? defaultReResolve;
    let liveCtx = ctx;
    try {
      liveCtx = await reResolve(ctx);
    } catch {
      liveCtx = ctx; // re-resolve failure → keep the current ctx; fall back to the restart hint below.
    }
    const live = liveCtx.agentOffline === false;
    // When NOT live, `bare.ts` performs an actual restart (re-exec) — so this message states only WHAT
    // was configured; it must NOT tell the user to "Restart `0`" (the restart happens for them).
    const message = live
      ? `Connected ${candidate.label} for this session.${modelHint}`
      : `Configured ${candidate.label} in ever.yml.${modelHint}`;
    log(message);
    return { candidate, accepted: true, wired: true, live, ctx: liveCtx, message };
  } catch {
    // A wiring failure (PM error, fs error) degrades to the offline session — never a crash.
    const message = `Could not configure ${candidate.label} automatically — try \`0 add ${
      candidate.kind === "server" ? SERVER_PROVIDER_ALIAS : candidate.providerAlias
    }\`.`;
    log(message);
    return { candidate, accepted: true, wired: false, live: false, ctx, message };
  }
}

/** The default in-process re-resolve: a fresh `makeContext` over the same cwd/profile. */
async function defaultReResolve(ctx: CommandContext): Promise<CommandContext> {
  // Imported lazily to avoid a static import cycle (kernel-bridge → … → here) at module load.
  const { makeContext } = await import("./kernel-bridge.js");
  return makeContext({
    cwd: ctx.cwd,
    ...(ctx.profile !== null ? { profile: ctx.profile.name } : {}),
  });
}
