/**
 * @ever-zero/plugin-runner-rivet — the plugin entry (055, contracts/runner-rivet.ts R1/R2/R3).
 *
 * Wires the Rivet provider into the kernel through the standard `EverPlugin` shape:
 * `provides[DurableExecutionProviderRef] = createRivetDurableProvider(...)`, selected by
 * `runner: rivet` in `ever.yml` (the `selectionKey: 'runner'` / `selectionId: 'rivet'` manifest
 * block in package.json — readable WITHOUT executing this module, NFR-009/§73.2). OPT-IN, never a
 * default (NFR-005, R3): absent this plugin OR an unselected `runner:`, the creds-free in-process
 * `process` runner wins the ref.
 *
 * Least privilege (NFR-004): `needs.secrets = ['RIVET_TOKEN']` (the bearer credential, BY NAME,
 * the ONLY secret) + `needs.net = [the endpoint host]`; the NON-SECRET endpoint itself is the
 * declarative `ever.yml` `runners.rivet.endpoint` option threaded through the provider factory.
 */

import { definePlugin, DurableExecutionProviderRef } from "@ever-zero/plugin";
import type { EverPlugin, PluginContext } from "@ever-zero/plugin";
import {
  createRivetDurableProvider,
  type RivetDurableProviderOptions,
} from "./rivet-provider.js";

/** The plugin package name (the manifest `name` + selection discriminator source). */
export const RIVET_RUNNER_PLUGIN_NAME = "@ever-zero/plugin-runner-rivet";

/**
 * The static `ever` manifest block (mirrors package.json — the contract's `RivetRunnerManifest`
 * shape, R1/R2). Exported as DATA so a census/UI/test reasons about it without executing anything.
 */
export const RIVET_RUNNER_MANIFEST = {
  name: RIVET_RUNNER_PLUGIN_NAME,
  ever: {
    provides: ["ever.durable-execution"] as const,
    category: "runner" as const,
    kind: "provider" as const,
    selectionKey: "runner" as const,
    selectionId: "rivet" as const,
    kinds: ["console", "rebake", "task"] as const,
    needs: {
      net: ["runners.rivet.endpoint"] as const,
      secrets: ["RIVET_TOKEN"] as const,
    },
  },
} as const;

/**
 * Read the NON-SECRET `runners.rivet.endpoint` option out of a merged config surface (the
 * declarative `ever.yml` block — never a secret, R2). Absent/malformed ⇒ `undefined` (the provider
 * reports the typed not-provisioned config error at first use, R5).
 */
export function rivetEndpointFromConfig(config: unknown): string | undefined {
  if (typeof config !== "object" || config === null) return undefined;
  const runners = (config as Record<string, unknown>)["runners"];
  if (typeof runners !== "object" || runners === null) return undefined;
  const rivet = (runners as Record<string, unknown>)["rivet"];
  if (typeof rivet !== "object" || rivet === null) return undefined;
  const endpoint = (rivet as Record<string, unknown>)["endpoint"];
  return typeof endpoint === "string" && endpoint.trim().length > 0 ? endpoint.trim() : undefined;
}

/**
 * Build the Rivet runner plugin. The provider is constructed LAZILY per boot (a factory over the
 * plugin context) so it reads the merged config's `runners.rivet.endpoint` + the by-name
 * `RIVET_TOKEN` env at resolve time — constructing it creds-free never throws (R5).
 */
export function createRivetRunnerPlugin(options: RivetDurableProviderOptions = {}): EverPlugin {
  return definePlugin({
    name: RIVET_RUNNER_PLUGIN_NAME,
    provides: [
      {
        ref: DurableExecutionProviderRef,
        impl: (ctx: PluginContext) => {
          // The kernel's runtime context carries the merged config + env; the loose canonical
          // PluginContext base does not declare them, so narrow STRUCTURALLY (the same pattern the
          // git/deploy providers use for their boot substrate).
          const rich = ctx as unknown as { config?: unknown; env?: unknown };
          const endpoint = options.endpoint ?? rivetEndpointFromConfig(rich.config);
          const env =
            options.env ??
            (typeof rich.env === "object" && rich.env !== null
              ? (rich.env as Record<string, string | undefined>)
              : undefined);
          return createRivetDurableProvider({
            ...options,
            ...(endpoint !== undefined ? { endpoint } : {}),
            ...(env !== undefined ? { env } : {}),
          });
        },
      },
    ],
  });
}

/** The zero-options default plugin instance (`0 add plugin-runner-rivet` installs this). */
const rivetRunnerPlugin: EverPlugin = createRivetRunnerPlugin();
export default rivetRunnerPlugin;
export { rivetRunnerPlugin };
