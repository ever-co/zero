/**
 * Bare `0` (no verb) — branch WITHOUT a model call on a cheap filesystem gate (data-model §1):
 *   - ever-repo    → the agentic console (feature 006)
 *   - empty        → scaffold (feature 011)
 *   - has-content  → autodiscover (feature 011)
 *   - detected-app → offer in-place init / full migration (feature 011 / 015)
 *
 * This is invoked directly by the binary entry (`bin/run.ts`) when argv carries no command, rather
 * than via an oclif `index` command. An oclif root command (id "") forces single-command-CLI mode
 * (`SINGLE_COMMAND_CLI_SYMBOL`), which mis-resolves the command file under ESM and emits a spurious
 * MODULE_NOT_FOUND warning on every invocation — handling bare argv here keeps the multi-verb tree
 * clean while preserving the exact branch behavior. The pure decision lives in `./dispatch.ts`
 * (`decideBareBranch`) and is unit-tested there.
 *
 * §006/FR-028 — bare argv DOES carry a `--profile <name>` overlay selector (CR-4): the bare path
 * parses no oclif command, so a tiny explicit `parseBareArgs` lifts `--profile <name>` (and the
 * `--profile=<name>` form) out of the residual argv and threads it into `makeContext({ profile })`.
 * `makeContext` already applies the named overlay (`resolveWithProfile`) onto ever.yml + `ctx.profile`,
 * so the console renders against the OVERLAID agent/config — the same overlay the verb path
 * (`0 config --profile staging`) already honored, now reaching the bare-`0` console too.
 */

import { spawnSync } from "node:child_process";
import { makeContext, resolveDeployOps, type CommandContext } from "./kernel-bridge.js";
import { decideBareBranch, type BareBranch } from "./dispatch.js";
import { APP_CHOICES, IN_PLACE_SUCCESS_REPORT, promptAppChoice } from "./detected-app.js";
import { launchConsole } from "./console/launch.js";
import { AllowRuleStore } from "./console/allow-rule-store.js";
import { resolveConsoleSurface } from "./console/console-surface.js";
import { resolveDeployRender } from "./ops/deploy-ops.js";
import { offerLocalAi, shouldOfferLocalAi } from "./local-ai-offer.js";
import { maybeOfferSelfUpdate, shouldRunUpdateCheck, JUST_RAN_ENV } from "./update-check.js";
import type { RepoContext } from "./repo-context.js";

/** The parsed bare-`0` argv: the residual tokens after lifting the flags the bare path understands. */
export interface BareArgs {
  /** The `--profile <name>` overlay selected on bare argv, if any (FR-028). */
  readonly profile?: string;
}

/**
 * Parse the residual bare-`0` argv (everything after the binary, with NO verb) for the flags the bare
 * path understands. Today that is only `--profile <name>` / `--profile=<name>` (FR-028) — a tiny,
 * explicit parse (no oclif command, matching the "handle bare argv here" design of this module). An
 * absent or malformed flag yields `{}` (no profile), so the console boots against the unoverlaid
 * config exactly as before (additive). Exported so a unit test can assert the parse directly.
 */
export function parseBareArgs(argv: readonly string[]): BareArgs {
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i]!;
    if (tok === "--profile") {
      const name = argv[i + 1];
      if (name !== undefined && !name.startsWith("-") && name.length > 0) return { profile: name };
      return {}; // dangling `--profile` with no value — ignore (no overlay), never crash.
    }
    if (tok.startsWith("--profile=")) {
      const name = tok.slice("--profile=".length);
      if (name.length > 0) return { profile: name };
      return {};
    }
  }
  return {};
}

/**
 * Run the bare `0` behavior: resolve the repo context (applying a `--profile` overlay when one was
 * selected on bare argv, FR-028), decide the branch, and act on it. The argv defaults to the process
 * residual (`process.argv.slice(2)`); a test passes an explicit argv to drive a profile end to end.
 */
export async function runBare(argv: readonly string[] = process.argv.slice(2)): Promise<void> {
  const { profile } = parseBareArgs(argv);
  // Thread the selected overlay into the context: `makeContext` applies the named profile on top of
  // ever.yml (resolveWithProfile) and exposes the resolved overlay as `ctx.profile`, so the console
  // renders against the overlaid agent/config (FR-028). Omitting `profile` keeps the base config.
  // `ctx` is a `let` because the bare-`0` local-AI OFFER (below, console branch) may RE-RESOLVE it
  // after wiring a detected local provider, so this session goes live without a restart.
  let ctx = await makeContext({ cwd: process.cwd(), ...(profile !== undefined ? { profile } : {}) });
  const branch = forceConsoleIfRequested(decideBareBranch(ctx.repo), ctx.repo, process.env);

  switch (branch.kind) {
    case "console": {
      // The agentic console (feature 006). Mounts the Ink app over the resolved AgentProvider, AND
      // wires the kernel-resolved GATED toolset into the ToolHost (gap #1, §40, FR-016): the console
      // now mounts a real read + guidance-edit toolset (plus any contributed plugin/MCP tools, hooks,
      // and discovered MCP prompts) instead of launching an empty host. Every tool the bounded loop
      // calls still clears the one permission model (NFR-004).
      //
      // CR-1/CR-2 — the in-console `/deploy` seam: resolve the DeployOps facade from this context so
      // typing `/deploy` reaches the SAME resolved DeployTarget `0 deploy` does (a thin pass-through,
      // Principle 8) and surfaces the deployed URL in the footer. `/preview` lazily starts the REAL
      // local dev server inside `launchConsole`. Both are creds-free by default (the local node
      // target / the offline render); the live hosted leg stays env-gated by the resolved target.
      // NON-TTY GUARD (the "Raw mode is not supported" crash): the interactive console reads
      // keystrokes, which needs a raw-mode-capable TTY stdin. When stdin is NOT a TTY (input is piped,
      // a CI runner, a `0 </dev/null`) AND this is not an explicitly-forced hosted session (whose
      // relayed stdin is driven over the wire), mounting the Ink keyboard loop is pointless — it can
      // never receive a keystroke — and historically risked the unguarded `setRawMode` throw. Exit
      // CLEANLY with an actionable, machine-readable hint instead of crashing or hanging. The forced
      // hosted floor (`EVER_FORCE_CONSOLE=1`) still mounts the console: its stdin is relayed, and the
      // input-line / confirm raw-mode reads stay inert (guarded by `isRawModeSupported`) without crashing.
      if (!stdinIsInteractive(process.stdin, process.env)) {
        console.log(
          JSON.stringify({
            branch: "console",
            interactive: false,
            reason: "no-tty",
            hint: "bare `0` opens an interactive console that needs a TTY. Run `0` in a real terminal, or use a one-shot verb (e.g. `0 fact \"…\"`, `0 build`, `0 dev`). Set EVER_FORCE_CONSOLE=1 for a hosted/relayed session.",
          }),
        );
        return;
      }
      // SELF-UPDATE OFFER: a real human at a real terminal is the only one who can answer a
      // y/n and be restarted in place, so — gated on a TTY, never in CI / the hosted relay console /
      // when opted out — quietly check (throttled to ~once/day, fail-safe offline) whether a newer
      // `ever-zero-cli` is published and OFFER to update. On accept the global update runs and we RE-EXEC a
      // fresh `0` (the new version takes over and the local-AI offer below runs in that fresh process);
      // on decline / no-update / offline we fall straight through to today's behavior. Sequenced BEFORE
      // the local-AI offer so the two never double-prompt in one launch. NEVER throws/blocks the boot.
      if (shouldRunUpdateCheck(process.env, process.stdin)) {
        const upd = await maybeOfferSelfUpdate({ log: ctx.log });
        if (upd.updated) {
          // Mark the chain so the re-exec'd (now-updated) process skips the check (a re-exec loop guard
          // that does NOT depend on the best-effort throttle write).
          process.env[JUST_RAN_ENV] = "1";
          ctx.log("Restarting `0` on the new version…");
          // Re-exec the `0` resolved from PATH (NOT the in-memory `argv[1]`): a global update replaces
          // the binary the shell's PATH lookup resolves, so spawning `0` by name picks up the NEW
          // version even when this process was launched from a version-pinned / shimmed path
          // (volta/asdf/pnpm-global) that npm left untouched. On a spawn failure, exit with a clear
          // hint — NEVER silently continue on the OLD code.
          const code = reExecZeroFromPath(ctx.cwd);
          if (code === null) {
            ctx.log("Updated — run `0` again to use the new version.");
          } else {
            process.exitCode = code; // propagate the restarted session's exit status (was discarded).
          }
          return; // updated ⇒ never continue on the OLD code (restart or exit with a hint).
        }
      }
      // BARE-`0` LOCAL-AI OFFER (the "just works" integration): when the resolved agent is the OFFLINE
      // FLOOR and ever.yml carries no explicit agent selection, DETECT a local provider the user already
      // has (a running Ollama/vLLM/LM Studio server, or an installed Claude Code / Codex CLI) and OFFER
      // to wire it for this session — so bare `0` connects to a real model even though no API key was
      // ever configured. On accept it wires ever.yml (a reviewable data diff), installs the provider
      // plugin, and RE-RESOLVES so THIS session goes live (the footer then shows the real model, not
      // "offline"); on decline it continues offline (current behavior). Fully fail-safe: a detection /
      // wiring / re-resolve error NEVER blocks the console — the worst case is the unchanged offline
      // session. Stdin is already known interactive here (the non-TTY guard above returned otherwise).
      if (shouldOfferLocalAi(ctx)) {
        const offer = await offerLocalAi(ctx);
        if (offer.accepted && offer.wired && !offer.live) {
          // The provider was wired into ever.yml + installed, but a JUST-installed plugin (e.g. the
          // Claude Code / Codex CLI provider) is NOT discoverable by THIS already-booted process — a
          // fresh `0` is required to pick it up. The rule: actually RESTART (don't keep running
          // the offline echo after the user agreed to use a provider). Re-exec `0` so the fresh boot
          // discovers the provider + goes live; if a re-exec is not possible, EXIT with a clear hint —
          // NEVER fall through to the offline console here.
          const label = offer.candidate?.label ?? "the configured provider";
          // Suppress a redundant self-update check in the immediate restart — independent of the
          // best-effort throttle write (a read-only cache must not let the fresh process re-prompt).
          process.env[JUST_RAN_ENV] = "1";
          ctx.log(`Restarting \`0\` to use ${label}…`);
          const code = reExecBareZero(ctx.cwd);
          if (code === null) {
            ctx.log("Could not restart automatically — run `0` again to use it.");
          }
          return; // accepted ⇒ never continue into the offline console (restart or exit)
        }
        ctx = offer.ctx; // live (server re-resolve succeeded) or unchanged-offline (declined / none).
      }
      const surface = resolveConsoleSurface({ repoRoot: ctx.cwd });
      // FR-008: LOAD the per-repo allow-rules the operator standing-approved in a PRIOR session, so this
      // NEW session SEEDS the gate with them — a rule granted before clears the matching write without
      // re-asking. `bare.ts` owns the async load (launchConsole stays sync); a missing/corrupt file
      // reads as an empty set (a first launch never fails). The store is threaded so a NEW grant this
      // session is persisted for the next one.
      const allowRuleStore = new AllowRuleStore(ctx.cwd);
      const seedAllowRules = await allowRuleStore.load();
      // Q1 — the footer's `model` segment showed `resolving…` FOREVER on this bare path (and on the
      // hosted console it powers): nothing ever passed a `model` to launchConsole, so the placeholder
      // never updated even though a real model-backed provider resolved and turns ran. Derive a display
      // label from the resolved ever.yml `agent.model` field (Principle 8 — a label, never a contract)
      // and seed it; `null` (offline floor / no usable model field) keeps the prior placeholder verbatim.
      const modelLabel = agentModelLabel(ctx.config, ctx.agentOffline);
      const controller = launchConsole({
        repoRoot: ctx.cwd,
        agent: ctx.agent,
        ...(modelLabel !== null ? { model: modelLabel } : {}),
        // Honest OFFLINE signal (no model key configured): footer shows `offline (no model)` instead of
        // the misleading `resolving…` placeholder, and the seed line tells the user how to go live.
        offline: ctx.agentOffline,
        tools: surface.tools,
        hooks: surface.hooks,
        mcpPrompts: surface.mcpPrompts,
        // FR-008: seed the gate with prior per-repo grants + thread the store so new grants persist.
        ...(seedAllowRules.length > 0 ? { seedAllowRules } : {}),
        allowRuleStore,
        ...(ctx.profile !== null ? { profileName: ctx.profile.name } : {}),
        deploy: makeDeploySeam(ctx),
        // exitOnCtrlC:false — never let Ink itself grab raw mode for its built-in Ctrl-C handler (which
        // would throw on a non-TTY hosted stdin). The console manages its own lifecycle; the input/
        // confirm lines already gate their raw-mode reads on `isRawModeSupported` (app.ts).
        render: { exitOnCtrlC: false },
      });
      // Fix B — do NOT return until the Ink console has actually EXITED. Under a real local TTY the
      // session is already held open by Ink reading stdin, so awaiting here is a no-op for local UX.
      // But under the no-TTY HOSTED floor (a spawned `0` with a piped/relayed stdin), nothing else
      // keeps the event loop alive after boot, so without this await `runBare` resolves and the worker
      // tears the PTY down in ~4s — before the browser terminal ever attaches ("session ended
      // immediately"). Awaiting `waitUntilExit()` keeps the process alive for the whole session.
      // The `?.()` tolerates a controller without the hook (e.g. a test double that mocks
      // `launchConsole`) — it simply returns immediately, exactly as before (additive, no regression).
      await controller.waitUntilExit?.();
      return;
    }
    case "scaffold":
      // Reuse the standalone prompts and writer. Never start a prompt or create a
      // project when a script is reading the branch decision.
      if (process.stdin.isTTY && process.stdout.isTTY && !process.env.CI) {
        const { runScaffolder, PromptCancelledError } = await import("create-ever-zero");
        try {
          await runScaffolder({
            targetDir: ctx.cwd,
            // The chosen project name need not match this folder's name.
            log: () => console.log("✓ created ./  ·  ever.yml + .ever/  committed"),
          });
        } catch (error) {
          if (!(error instanceof PromptCancelledError)) throw error;
          process.exitCode = 130;
        }
        return;
      }
      console.log(
        JSON.stringify({
          branch: "scaffold",
          hint: "Run `0 init` (`zero init` in PowerShell) to start a project here, or run the CLI in a terminal for guided setup.",
        }),
      );
      return;
    case "autodiscover":
      // A dir with existing CONTENT (no ever.yml) is also a scaffolder concern: `create-ever-zero`
      // autodiscovers the content into an Ever Zero repo. `0 init` performs the in-place initialization.
      console.log(
        JSON.stringify({
          branch: "autodiscover",
          hint: "Run `0 init` (`zero init` in PowerShell) to initialize an Ever Zero repo alongside the existing content.",
        }),
      );
      return;
    case "offer-init": {
      // Only in-place setup is an action here. Migration needs a destination and shadow
      // needs an initialized data repo and an authorized origin (features 015 and 014).
      if (!process.stdin.isTTY || !process.stdout.isTTY || process.env.CI) {
        console.log(JSON.stringify({
          branch: "offer-init",
          detectedApp: ctx.repo.detectedApp,
          choices: APP_CHOICES,
          hint: "Run `0 init` here, `0 migrate --help` for source migration, or `0 shadow --help` for traffic observation.",
        }));
        return;
      }
      const choice = await promptAppChoice(ctx.repo.detectedApp === "next" ? "Next.js" : "Astro");
      switch (choice) {
        case "init-in-place": {
          const { initInPlace } = await import("create-ever-zero");
          await initInPlace(ctx.cwd);
          console.log(IN_PLACE_SUCCESS_REPORT.join("\n"));
          break;
        }
        case "source-migration":
          console.log("Run `0 migrate --help` to choose a separate output directory for migration.");
          break;
        case "observe-traffic":
          console.log("Run `0 shadow --help` from an initialized Ever Zero repo. Use an origin you control.");
          break;
        case "cancel":
          console.log("Setup cancelled. No files changed.");
          process.exitCode = 130;
          break;
        case "invalid":
          console.log("Choose a, b or c. No files changed.");
          process.exitCode = 2;
          break;
      }
      return;
    }
    default:
      console.log(JSON.stringify({ branch: "console" }));
  }
}

/** The explicit env signal that opts an `ever.yml`-only (no `.ever/`) repo into the bare-`0` console. */
export const FORCE_CONSOLE_ENV = "EVER_FORCE_CONSOLE";

/**
 * Whether bare `0` should mount the INTERACTIVE Ink console for this stdin. The console reads
 * keystrokes, which requires a raw-mode-capable TTY; a non-TTY stdin (piped input, CI, `</dev/null`)
 * can never feed it, and mounting the keyboard loop there is at best useless and historically risked
 * the unguarded "Raw mode is not supported on the current process.stdin" throw.
 *
 * Returns `true` when stdin reports `isTTY` (a real terminal) OR when the explicit hosted signal
 * `EVER_FORCE_CONSOLE=1` is set (a spawned `0` whose stdin is RELAYED over the wire — non-TTY but
 * legitimately interactive; its input/confirm raw-mode reads stay inert via `isRawModeSupported`, so
 * it mounts without crashing). Otherwise `false`, and the caller exits cleanly with a helpful hint
 * rather than crashing or hanging. Exported so a unit test can assert the decision directly.
 */
export function stdinIsInteractive(
  stdin: Pick<NodeJS.ReadStream, "isTTY">,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (stdin.isTTY === true) return true;
  // A forced hosted session is interactive over its relayed stdin even though `isTTY` is false.
  if (env[FORCE_CONSOLE_ENV] === "1") return true;
  return false;
}

/**
 * Additive HOSTED-console robustness aid (never changes local UX). The bare-`0` branch normally
 * requires BOTH `ever.yml` AND a `.ever/` dir to open the console ({@link decideBareBranch} via the
 * `ever-repo` dirState) — a materialized data-repo that carries `ever.yml` but no `.ever/` would
 * otherwise fall through to `autodiscover`/`offer-init` and the console would never mount (root cause
 * A on the hosted floor). When (and ONLY when) the explicit `EVER_FORCE_CONSOLE=1` signal is set AND a
 * `ever.yml` is present, override a non-console branch to `console` so a hosted session can still open.
 *
 * This is strictly gated behind the env signal, so with the signal absent the decision is returned
 * VERBATIM — local autodiscover/offer-init/scaffold behavior is byte-for-byte unchanged (the default
 * never sees this override). Already-`console` decisions and any branch without an `ever.yml` are also
 * returned unchanged (the signal only ever PROMOTES an ever.yml-bearing dir TO the console — it never
 * demotes, and never forces a console where there is no config to render against).
 */
export function forceConsoleIfRequested(
  branch: BareBranch,
  repo: RepoContext,
  env: NodeJS.ProcessEnv = process.env,
): BareBranch {
  // Only the explicit, exact opt-in value flips behavior — an unset/empty/other value is a no-op so a
  // stray export can never silently change the local default.
  if (env[FORCE_CONSOLE_ENV] !== "1") return branch;
  // Already heading to the console (a real ever-repo) — nothing to promote.
  if (branch.kind === "console") return branch;
  // Never force a console with NO config to render against (an empty/content/detected dir with no
  // ever.yml stays on its hand-off branch even under the signal).
  if (repo.everYmlPath === null) return branch;
  return { kind: "console", repo };
}

/**
 * Derive the footer's model label from the resolved context (Q1 — the footer's `model` segment showed
 * the `resolving…` placeholder FOREVER because the bare-`0` path never supplied a `model` to
 * {@link launchConsole}, even though a real model-backed provider had resolved and turns ran — and the
 * hosted SaaS console runs this exact bare path, so the gap was most visible there).
 *
 * The label reflects the resolved `ever.yml` `agent.model` FIELD (Principle 8 — a display label, never
 * the contract). Two shapes are accepted because they coexist in the wild: the `ever.yml` `agent:`
 * block's `{ vendor, name }` (what the OpenRouter/AI-SDK providers parse) and core's `ModelRef`
 * `{ provider, model }` / gateway `"provider/model"` string. Returns:
 *   - `null` when the agent is the deterministic OFFLINE FLOOR ({@link CommandContext.agentOffline}) —
 *     no real model resolved, so we make no claim and the footer keeps the prior `resolving…`
 *     placeholder (byte-for-byte the current behavior for an offline/creds-free repo);
 *   - `null` when no usable `agent.model` field is present (same prior placeholder);
 *   - otherwise the `"<left>/<right>"` (or bare model) string the footer shows.
 *
 * Display-only + fully DEFENSIVE: it reads untyped config and NEVER throws, so a malformed `agent:`
 * block can only fall back to the placeholder, never break the console boot. Exported for unit tests.
 */
export function agentModelLabel(config: unknown, agentOffline: boolean): string | null {
  // Only claim a model when a REAL provider resolved — an offline floor has no routed model.
  if (agentOffline) return null;
  const agent = (config as { agent?: unknown } | null | undefined)?.agent;
  if (agent === null || typeof agent !== "object") return null;
  const model = (agent as { model?: unknown }).model;
  if (typeof model === "string") {
    const trimmed = model.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (model !== null && typeof model === "object") {
    const m = model as Record<string, unknown>;
    // `{ vendor, name }` (ever.yml provider block) OR `{ provider, model }` (core ModelRef) — support both.
    const left =
      typeof m.vendor === "string" && m.vendor.length > 0
        ? m.vendor
        : typeof m.provider === "string" && m.provider.length > 0
          ? m.provider
          : null;
    const right =
      typeof m.name === "string" && m.name.length > 0
        ? m.name
        : typeof m.model === "string" && m.model.length > 0
          ? m.model
          : null;
    if (left !== null && right !== null) return `${left}/${right}`;
    if (right !== null) return right;
  }
  return null;
}

/**
 * Re-exec a FRESH bare `0` in `cwd` — a real "restart" after the local-AI offer wired + installed a
 * provider this already-booted process cannot discover (a just-installed CLI provider plugin). Inherits
 * the terminal (`stdio:"inherit"`) so the new console takes over; blocks until it exits, then returns
 * its exit code. Returns `null` when a re-exec is not possible (spawn error) so the caller falls back to
 * a "run `0` again" hint — NEVER a silent offline session. Re-runs the SAME invocation
 * (`process.execPath` + `process.argv.slice(1)`); the fresh kernel boot discovers the new provider and
 * resolves it live.
 */
function reExecBareZero(cwd: string): number | null {
  try {
    const result = spawnSync(process.execPath, process.argv.slice(1), {
      stdio: "inherit",
      cwd,
      env: process.env,
    });
    if (result.error) return null;
    return result.status ?? 0;
  } catch {
    return null;
  }
}

/**
 * Re-exec the `0` command as resolved from PATH (NOT the captured `process.argv[1]`) — the restart used
 * AFTER a GLOBAL self-update. A `npm install -g ever-zero-cli@latest` replaces the binary that the shell's
 * PATH lookup resolves; re-running the in-memory `argv[1]` would relaunch the OLD bytes when this
 * process was launched from a version-pinned / shimmed install path (volta/asdf/pnpm-global, or an npm
 * prefix mismatch). Spawning `0` by NAME with `shell:true` lets the OS resolve the freshly-installed
 * binary (incl. the Windows `.cmd` shim via PATHEXT). The residual argv (`--profile <name>`, …) is
 * forwarded as a command STRING (no args array) so the shell resolves the shim without the DEP0190
 * args-array deprecation — the tokens are the operator's own argv, not untrusted input. Inherits the
 * terminal; returns the child's exit code, or `null` when it could not spawn (caller prints a hint).
 */
function reExecZeroFromPath(cwd: string): number | null {
  try {
    const extra = process.argv.slice(2);
    const command = extra.length > 0 ? `0 ${extra.join(" ")}` : "0";
    const result = spawnSync(command, {
      stdio: "inherit",
      cwd,
      env: process.env,
      shell: true,
    });
    if (result.error) return null;
    return result.status ?? 0;
  } catch {
    return null;
  }
}

/**
 * Build the in-console `/deploy` seam (CR-1) from a resolved {@link CommandContext}: it reaches the
 * SAME resolved DeployTarget `0 deploy` does (a thin pass-through, Principle 8) and reports the
 * deployed URL + environment for the footer. `/deploy --prod` selects production; the default is a
 * preview deploy — mirroring the `0 deploy` verb's flags. The render shipped is the existing `0 build`
 * artifact (or a synthetic placeholder ref) — the console NEVER re-renders here, exactly like the verb.
 *
 * Creds-free by default: with a local node target resolved the deploy is purely local; with NO target
 * provisioned the resolved `DeployOps.deploy` throws `DeployTargetNotProvisionedError`, which the
 * console surfaces as an honest system line (run `0 add <deploy-target>` + `0 link`) — never a crash,
 * never a silent success. The live hosted leg stays env-gated by the resolved target.
 */
function makeDeploySeam(ctx: CommandContext): (args: string) => Promise<{ url: string; env: string }> {
  return async (args: string): Promise<{ url: string; env: string }> => {
    const prod = /(^|\s)--prod(\s|$)/.test(args);
    const prebuilt = /(^|\s)--prebuilt(\s|$)/.test(args);
    const env = prod ? "production" : "preview";
    const ops = resolveDeployOps(ctx);
    const { render } = await resolveDeployRender(ctx.cwd, env);
    const result = await ops.deploy(render, { prod, prebuilt });
    return { url: result.url, env };
  };
}
