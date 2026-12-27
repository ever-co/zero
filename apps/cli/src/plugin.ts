/**
 * plugin — the `0` CLI as an Ever Zero plugin, authored through `definePlugin` (§31–§32, §73).
 *
 * The CLI's built-in verbs are contributed to the kernel's `CommandPoint` so the command tree is
 * discoverable through the same accumulating extension mechanism a third-party plugin uses to add
 * `0 <topic>:<cmd>` (§70.4 / §32 Table 15). Plugin-contributed verbs accumulate ALONGSIDE these.
 *
 * v2 (034-cli-ops-verbs): the three runtime contribution surfaces — new ops **verbs**, new console
 * **tools**, new **slash commands** (incl. `/mcp__<server>__<prompt>`) — all load at runtime via the
 * `@ever-zero/plugin-NAME` manifest and `0 add` (a reviewable ever.yml diff, no core rebuild), each gated
 * by the one permission model (FR-029, §70.4, Principle 9). The verb surface below now carries the
 * Vercel-parity ops verbs (`pull`/`domains`/…) + the named memory verbs (`memory`/`validate`/`agents`).
 *
 * This plugin carries NO model vendor (CON-001, Principle 8): it references only the typed tokens
 * and contributes command metadata; the actual model access is the resolved `AgentProvider` the
 * runtime drives. `definePlugin` is a typed identity helper — it returns the object unchanged.
 */

import { definePlugin, CommandPoint, ObservabilityPoint, DeploymentsProviderRef } from "@ever-zero/plugin";
import type { CommandContribution, DeploymentsProvider, PluginContext } from "@ever-zero/plugin";
import { COMMAND_SURFACE } from "./command-surface.js";
import { createDefaultDeploymentsProvider } from "./ops/default-deployments-provider.js";

/** Build the `CommandContribution[]` from the typed verb catalog (the verb register only). */
function commandContributions(): CommandContribution[] {
  return COMMAND_SURFACE.filter((v) => v.register === "verb").map((v) => ({
    name: v.name,
    // The kernel-level contribution carries metadata; the executable body is the oclif Command
    // class resolved from `./dist/commands`. `run` is a thin marker here (the oclif tree runs it).
    run: () => v,
  }));
}

/**
 * The `0` CLI plugin. It:
 *   - `register`: contributes every core verb to the CommandPoint (so the tree is discoverable),
 *     plus a telemetry sink to the ObservabilityPoint;
 *   - `hooks.observe`: forwards lifecycle events to the CLI's structured logger (fire-and-forget).
 *
 * It provides NO swappable capability of its own — the CLI is the SURFACE that drives the
 * providers other plugins supply (AgentProvider, GitProvider, DeployTarget, …).
 */
const everCliPlugin = definePlugin({
  name: "ever-cli",
  enforce: "pre", // the command surface should be present before contributed verbs layer on.

  // 049 FR-024 (I9 creds-free default): the CLI binds the DEFAULT `DeploymentsProvider` over the
  // LOCAL DeployStore (`ever.output/deployments.json`) behind `DeploymentsProviderRef`
  // ('ever.deployments') — list/get over locally-recorded deploy events, ZERO cloud credentials.
  // A hosted/self-host target's durable provider REPLACES it behind the same token (Principle 8);
  // resolution happens ONCE at boot (NFR-010). The project root comes from the kernel-supplied boot
  // substrate (`ctx.boot.dir`), falling back to the process cwd.
  provides: [
    {
      ref: DeploymentsProviderRef,
      impl: (ctx: PluginContext): DeploymentsProvider =>
        createDefaultDeploymentsProvider({ cwd: ctx.boot?.dir ?? process.cwd() }),
    },
  ],

  register(reg) {
    const commands = reg.get(CommandPoint);
    for (const contribution of commandContributions()) {
      commands.add(contribution);
    }
    reg.get(ObservabilityPoint).add({
      name: "ever-cli",
      emit: (event) => {
        // Fire-and-forget telemetry sink for verb invocations (OTel spans land here later).
        // TODO(M2): export to the configured OpenTelemetry collector instead of stderr.
        void event;
      },
    });
  },

  hooks: {
    observe: (event) => {
      // The parallel observe phase: surface verb/deploy/loop events. Fire-and-forget only.
      void event;
    },
  },
});

export default everCliPlugin;
