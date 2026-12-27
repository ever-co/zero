/**
 * `0 watch` — regenerate as the repo or a connected source changes (FR-021).
 *
 * A long-lived verb: it subscribes to data-repo change events (the content roots + `.ever/`) via a
 * REAL local `fs.watch` and RE-RENDERS the affected routes through the resolved `AgentProvider` (the
 * deterministic OFFLINE provider when creds-free, Principle 8). The CLI surfaces the change stream; the
 * runtime owns regeneration. With `--once` (tests/CI) it renders the baseline, reports the watched
 * roots, then stops — staying one-shot. With NO agent resolved it degrades to the watched-roots
 * acknowledgement (Principle 8), never crashing.
 */

import { Flags } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { startWatch, WATCH_DIRS, type WatchHandle } from "../watcher.js";

export default class Watch extends EverCommand {
  static override summary = "Regenerate as the repo or a connected source changes.";
  static override description =
    "Subscribes to data-repo change events (the content roots + `.ever/`) via a real local fs.watch " +
    "and re-renders the affected routes through the resolved model (the offline provider when " +
    "creds-free). A long-lived verb: it holds the process open until interrupted. `--once` renders the " +
    "baseline + reports the watched roots, then stops (one-shot for tests/CI) (FR-021).";
  static override examples = ["0 watch", "0 watch --once"];
  static override flags = {
    once: Flags.boolean({ description: "render the baseline + report the watched roots, then stop", default: false }),
    json: Flags.boolean({ description: "machine-readable output", default: false }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    if (!ctx.isEverRepo || ctx.resolved === null) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }
    const { flags } = await this.parse(Watch);

    // With NO model resolved the watcher cannot regenerate; degrade to acknowledging the change stream
    // (the declared watch roots) so a non-interactive caller can detach (Principle 8; creds-free).
    if (ctx.agent === null) {
      return this.ok({
        phase: "watch",
        watching: [...WATCH_DIRS],
        regenerating: false,
        reason: "no-agent",
      });
    }

    // START the REAL watcher: render the baseline, then watch the data-repo roots and re-render on
    // change. `watching` reflects the roots that actually exist on disk (a missing root is not watched).
    const handle: WatchHandle = await startWatch({ cwd: ctx.cwd, agent: ctx.agent });
    const result = this.ok({
      phase: "watch",
      watching: handle.watching,
      regenerating: true,
      routes: handle.routes.map((r) => r.route),
      routeCount: handle.routes.length,
      epoch: handle.epoch(),
    });

    // `--once` keeps the verb one-shot (tests/CI): stop the watcher after rendering the baseline.
    // Otherwise hold the long-lived process open until the operator interrupts it (a real watcher).
    if (flags.once) {
      await handle.close();
    } else {
      await this.keepAlive(handle);
    }
    return result;
  }

  /** Keep the watcher alive until SIGINT/SIGTERM, then stop it cleanly. */
  private keepAlive(handle: { close(): Promise<void> }): Promise<void> {
    return new Promise<void>((resolve) => {
      const stop = (): void => {
        void handle.close().then(() => resolve());
      };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
    });
  }
}
