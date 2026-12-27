/**
 * `0 dev` — run the renderer locally with live reload + a preview URL (FR-006).
 *
 * The CLI surfaces the preview URL AND starts a REAL local dev server. The deterministic dev PLAN —
 * the routes that would be served (cheap no-model content scan), the per-environment (development)
 * model, and the env-var references in scope — is still assembled and reported. ON TOP of that, when
 * an `AgentProvider` is resolved (the deterministic OFFLINE provider when creds-free, Principle 8),
 * `0 dev` RENDERS each route through that model seam, lowers the structured Output to HTML, and binds
 * a `node:http` listener (Node built-ins only — no Vite/Nitro vendor) that serves the rendered pages
 * with file-watch live-reload. The REAL listening URL + `serving: true` are reported.
 *
 * The server is long-lived: in a TTY `0 dev` keeps the process alive until interrupted; with
 * `--once` (used by tests / CI) it renders + binds, reports the real URL, then closes the listener so
 * the verb stays one-shot. With NO agent resolved the verb degrades to the plan + preview URL.
 */

import { Flags } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { buildOpPlan } from "../ops/plan.js";
import { startDevServer } from "../dev-server.js";
import { buildChannelHandlers } from "../channels-runtime.js";
import { resolveInboundGate, resolveChannelObserver } from "../channels-runtime.js";
import { buildOutputModeRenderHook } from "../render-targets.js";

/** The conventional local dev preview port when none is requested (the footer link). */
const DEFAULT_DEV_PORT = 3000;

/**
 * How many NEXT ports `0 dev` tries when the requested one is already in use (EADDRINUSE) before
 * giving up. A non-zero default makes `0 dev` resilient to a port collision (another app on 3000)
 * instead of hard-failing; the operator can still pin a single port with `--no-port-fallback`.
 */
const DEFAULT_PORT_FALLBACK_ATTEMPTS = 20;

export default class Dev extends EverCommand {
  // `0 serve` is a conventional spelling of `0 dev`; the alias lets oclif resolve it to this command,
  // and a dedicated `serve` command (commands/serve.ts) subclasses Dev so `0 serve --help` is clean.
  static override aliases = ["serve"];
  static override summary = "Run the renderer locally with live reload + preview URL.";
  static override description =
    "Assembles the deterministic dev PLAN (routes served, the development-environment model, env-var " +
    "references in scope) AND starts a REAL local dev server: it renders each route through the " +
    "resolved model (the deterministic offline provider when creds-free), serves the lowered HTML over " +
    "a bound node:http listener, and live-reloads on content changes. `--once` binds + reports the " +
    "real URL then closes (one-shot for tests/CI); otherwise the server stays up until interrupted.";
  static override examples = [
    "0 dev            # serve on the default port (3000); auto-falls-back to the next free port if taken",
    "0 dev --port 4000",
    "0 dev --no-port-fallback  # fail on EADDRINUSE instead of auto-picking the next free port",
    "0 dev --no-instant-home   # render the WHOLE site before serving (default serves HOME first)",
    "0 dev --once     # render + bind + report the URL, then exit (CI)",
  ];
  static override flags = {
    port: Flags.integer({ description: "the local dev port (1..65535); 0 binds an ephemeral port", default: DEFAULT_DEV_PORT, min: 0, max: 65535 }),
    once: Flags.boolean({ description: "bind + report the real URL, then close (one-shot)", default: false }),
    // `--no-port-fallback` pins a single port (fails on EADDRINUSE); the default auto-falls-back to the
    // next free port so a busy 3000 does not hard-fail the verb.
    "port-fallback": Flags.boolean({
      description: "on EADDRINUSE, try the next free port (default); use --no-port-fallback to fail instead",
      default: true,
      allowNo: true,
    }),
    // PROGRESSIVE INSTANT HOME (030 §41/§60 FR-001/FR-002): the killer-demo turn — serve HOME the moment
    // it resolves + build the rest in the background. On by default; `--no-instant-home` renders the whole
    // site up-front before serving (the historical behavior).
    "instant-home": Flags.boolean({
      description: "serve HOME first + build the rest in the background (default); --no-instant-home renders the whole site first",
      default: true,
      allowNo: true,
    }),
    json: Flags.boolean({ description: "machine-readable output", default: false }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    if (!ctx.isEverRepo || ctx.resolved === null) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }
    const { flags } = await this.parse(Dev);
    // dev always runs the `development` environment scope (§62).
    const plan = await buildOpPlan(ctx.cwd, "dev", "development");

    // With NO model resolved the dev server cannot render; degrade to the deterministic plan + the
    // conventional preview URL (the creds-free floor) rather than erroring (Principle 8).
    if (ctx.agent === null) {
      return this.ok({
        phase: "dev",
        previewUrl: `http://localhost:${flags.port}`,
        liveReload: true,
        routes: plan.routes,
        routeCount: plan.routes.length,
        model: plan.model,
        env_refs: plan.env,
        serving: false,
        reason: "no-agent",
      });
    }

    // START the REAL dev server: render every route through the resolved AgentProvider, serve the
    // lowered HTML on a bound node:http listener, and live-reload on content changes. The URL is REAL.
    // PORT AUTO-FALLBACK: when the requested port is taken (EADDRINUSE) the server tries the next free
    // one (unless `--no-port-fallback`), so a busy 3000 does not hard-fail the verb. If the bind STILL
    // fails (fallback off, or exhausted), report it HONESTLY as a non-zero exit instead of an opaque crash.
    const fallbackAttempts = flags["port-fallback"] ? DEFAULT_PORT_FALLBACK_ATTEMPTS : 0;
    // 038 INBOUND CHANNELS (FR-006): when ever.yml declares a non-empty `channels:` block, build the
    // LIVE inbound-channel runtime from the SAME declared kinds `0 channels` surfaces (FR-017) and mount
    // it on the dev server so `POST ${prefix}/<name>` runs the shipped provider's `accept` instead of
    // 404ing. The bridge handles each turn through the resolved agent (the OFFLINE floor when creds-free,
    // Principle 8); the policy gate STEP still runs (ALLOW fallback in dev). A ZERO-CHANNEL repo yields
    // `null` here ⇒ the dev server is byte-identical to today (the channels surface is purely additive).
    // FR-017: thread the resolved ObservabilityPoint sinks so each inbound step (receive → auth →
    // verify → gate → handle → reply) is observable on the shipped `0 dev` path — an operator sees
    // inbound traffic + denials. `undefined` when no sink is bound ⇒ the provider fires nothing (additive).
    const channelObserver = resolveChannelObserver(ctx);
    const channels = buildChannelHandlers({
      cwd: ctx.cwd,
      agent: ctx.agent,
      config: ctx.config,
      gate: resolveInboundGate(ctx),
      ...(channelObserver !== undefined ? { observe: channelObserver } : {}),
    });
    // OPT-IN OUTPUT MODE (004/018 FR-010 — the W7 close-out): when ever.yml declares an `output:` mode
    // (`app:rsc` / `mobile`) AND its renderer plugin in `plugins:`, build the render hook that lowers
    // each route through that mode's renderer (React for `app:rsc`, the mobile shell for `mobile`). A
    // config with no opt-in mode/renderer yields `undefined` ⇒ the dev server keeps its byte-identical
    // built-in inert lowering (additive; OSS-only default preserved). Best-effort: a declared-but-
    // uninstalled renderer is warned + skipped inside the builder, never fatal here.
    const outputMode = (await buildOutputModeRenderHook(ctx.config)) ?? null;
    let server;
    try {
      server = await startDevServer({
        cwd: ctx.cwd,
        agent: ctx.agent,
        port: flags.port,
        portFallbackAttempts: fallbackAttempts,
        // Thread the 041 instruction-layer preamble assembled at boot (kernel-bridge) onto the render
        // path (FR-014) so the served plan carries the authored instructions + their contentHash.
        // `null` for a greenfield repo with no instruction file ⇒ byte-identical to before (FR-010).
        instructionPreamble: ctx.instructionPreamble,
        // The 038 live inbound-channel runtime (null for a zero-channel repo ⇒ unchanged dev server).
        channels,
        // The 004/018 opt-in output-mode render hook (null ⇒ unchanged inert lowering).
        outputMode,
        // PROGRESSIVE INSTANT HOME (030 §41/§60, FR-001/FR-002 — the killer-demo turn): render HOME first
        // and serve it the moment it resolves (the preview URL is live in seconds), then ENQUEUE the rest
        // of the site map to a creds-free durable tail that fills in AFTER the URL is live — never awaited
        // on the critical path. This is the shipped `0` caller that runs `runInstantHomeTurn`; disable it
        // with `--no-instant-home` to fall back to the whole-site render (all routes ready before serve).
        instantHome: flags["instant-home"],
      });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "EADDRINUSE") {
        return this.fail(
          {
            error: "port-in-use",
            phase: "dev",
            port: flags.port,
            hint: flags["port-fallback"]
              ? `ports ${flags.port}..${flags.port + fallbackAttempts} are all in use — free one, or pass --port <n>.`
              : `port ${flags.port} is in use — pass --port <n>, or drop --no-port-fallback to auto-pick the next free port.`,
          },
          1,
        );
      }
      throw err;
    }
    // The port may DIFFER from the requested one if a fallback kicked in — report both so the operator
    // (or a driving agent reading `--json`) sees which port actually bound.
    const portFellBack = server.port !== flags.port && flags.port !== 0;
    const result = this.ok({
      phase: "dev",
      previewUrl: server.url,
      liveReload: true,
      routes: plan.routes,
      routeCount: plan.routes.length,
      servedRoutes: server.routes.map((r) => r.route),
      model: plan.model,
      env_refs: plan.env,
      // `serving` is now REAL: the listener is bound and answering on `previewUrl`.
      serving: true,
      port: server.port,
      requestedPort: flags.port,
      portFellBack,
      // 038: the mounted inbound-channel surface (prefix + kind names), so an operator (or a driving
      // agent reading `--json`) sees which `${prefix}/<kind>` routes accept inbound deliveries. Omitted
      // for a zero-channel repo (the additive surface adds NOTHING when no channel is declared).
      ...(channels !== null
        ? { channels: { prefix: channels.prefix, kinds: [...channels.kinds].sort() } }
        : {}),
      // 004/018: the active opt-in output mode (the renderer the routes lowered through), so an operator
      // (or a driving agent reading `--json`) sees that e.g. `app:rsc` / `mobile` is serving. Omitted
      // when no opt-in mode is declared (the default inert path adds nothing).
      ...(outputMode !== null
        ? {
            outputMode: outputMode.mode.subMode
              ? `${outputMode.mode.mode}:${outputMode.mode.subMode}`
              : outputMode.mode.mode,
          }
        : {}),
    });

    // OBSERVABILITY (the buffered-`--json` bug): the result JSON is only emitted by the base AFTER
    // `oneShot` returns — which, for a long-lived server (no `--once`), is when the process is
    // interrupted. So `0 dev --json` used to buffer the previewUrl until exit, making it unobservable
    // while serving. Flush a `listening` line as soon as the listener is bound so a caller can read the
    // REAL previewUrl immediately and start hitting it. `--once` keeps the historical single-shot output.
    if (!flags.once) {
      this.log(
        JSON.stringify({
          phase: "dev",
          event: "listening",
          previewUrl: server.url,
          port: server.port,
          requestedPort: flags.port,
          portFellBack,
          serving: true,
          // 038: surface the mounted inbound-channel surface on the early `listening` flush too, so a
          // caller reading `--json` sees the live `${prefix}/<kind>` routes WITHOUT waiting for the
          // buffered result envelope (which only prints at process exit for a long-lived server).
          ...(channels !== null
            ? { channels: { prefix: channels.prefix, kinds: [...channels.kinds].sort() } }
            : {}),
          // 004/018: surface the active opt-in output mode on the early `listening` flush too, so a
          // caller reading `--json` sees that e.g. `app:rsc` / `mobile` is serving WITHOUT waiting for
          // the buffered result envelope (which only prints at process exit for a long-lived server).
          ...(outputMode !== null
            ? {
                outputMode: outputMode.mode.subMode
                  ? `${outputMode.mode.mode}:${outputMode.mode.subMode}`
                  : outputMode.mode.mode,
              }
            : {}),
        }),
      );
    }

    // `--once` keeps the verb one-shot (tests/CI): drain the instant-home background tail to quiescence
    // (never on the critical path — the URL was already reported above), then close the listener. The
    // drain is a no-op on the whole-site path (`--no-instant-home`). Otherwise keep the long-lived
    // process alive until the operator interrupts it (a real dev server; the tail fills in as it serves).
    if (flags.once) {
      await server.whenTailIdle();
      await server.close();
    } else {
      await this.keepAlive(server);
    }
    return result;
  }

  /** Keep the dev server alive until SIGINT/SIGTERM, then close the listener cleanly. */
  private keepAlive(server: { close(): Promise<void> }): Promise<void> {
    return new Promise<void>((resolve) => {
      const stop = (): void => {
        void server.close().then(() => resolve());
      };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
    });
  }
}
