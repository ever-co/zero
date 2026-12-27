/**
 * @ever-zero/plugin-runner-temporal — the plugin entry (055, contracts/runner-temporal.ts T1/T2/T3).
 *
 * Wires the Temporal provider into the kernel through the standard `EverPlugin` shape:
 * `provides[DurableExecutionProviderRef] = createTemporalDurableProvider(...)`, selected by
 * `runner: temporal` in `ever.yml` (the `selectionKey: 'runner'` / `selectionId: 'temporal'`
 * manifest block in package.json — readable WITHOUT executing this module, NFR-009/§73.2).
 * OPT-IN, never a default (NFR-005, T3): absent this plugin OR an unselected `runner:`, the
 * creds-free in-process `process` runner wins the ref — even though Temporal is MIT OSS and a
 * local dev server needs no credential (the rule is about default SELECTION, not licensing).
 *
 * Least privilege (NFR-004): `needs.secrets = ['TEMPORAL_API_KEY']` (the connection credential,
 * BY NAME, the ONLY secret — or the mTLS key NAMES for self-host-with-TLS) + `needs.net = [the
 * server address host]`; the NON-SECRET address/namespace/taskQueue are the declarative
 * `ever.yml` `runners.temporal.{address,namespace,taskQueue}` options threaded through the
 * provider factory.
 */

import { definePlugin, DurableExecutionProviderRef } from "@ever-zero/plugin";
import type { EverPlugin, PluginContext } from "@ever-zero/plugin";
import {
  createTemporalDurableProvider,
  type TemporalDurableProviderOptions,
} from "./temporal-provider.js";

/** The plugin package name (the manifest `name` + selection discriminator source). */
export const TEMPORAL_RUNNER_PLUGIN_NAME = "@ever-zero/plugin-runner-temporal";

/**
 * The static `ever` manifest block (mirrors package.json — the contract's
 * `TemporalRunnerManifest` shape, T1/T2). Exported as DATA so a census/UI/test reasons about it
 * without executing anything.
 */
export const TEMPORAL_RUNNER_MANIFEST = {
  name: TEMPORAL_RUNNER_PLUGIN_NAME,
  ever: {
    provides: ["ever.durable-execution"] as const,
    category: "runner" as const,
    kind: "provider" as const,
    selectionKey: "runner" as const,
    selectionId: "temporal" as const,
    kinds: ["console", "rebake", "task"] as const,
    needs: {
      net: ["runners.temporal.address"] as const,
      secrets: ["TEMPORAL_API_KEY"] as const,
    },
  },
} as const;

/**
 * Read the NON-SECRET `runners.temporal.{address,namespace,taskQueue,relayPublishUrl,
 * allowInsecure}` options out of a merged config surface (the declarative `ever.yml` block —
 * never a secret, T2). Absent/malformed keys ⇒ omitted (the provider reports the typed
 * not-provisioned config error at first use, T5).
 */
export function temporalOptionsFromConfig(
  config: unknown,
): Pick<
  TemporalDurableProviderOptions,
  "address" | "namespace" | "taskQueue" | "relayPublishUrl" | "allowInsecure"
> {
  if (typeof config !== "object" || config === null) return {};
  const runners = (config as Record<string, unknown>)["runners"];
  if (typeof runners !== "object" || runners === null) return {};
  const t = (runners as Record<string, unknown>)["temporal"];
  if (typeof t !== "object" || t === null) return {};
  const block = t as Record<string, unknown>;
  const str = (key: string): string | undefined => {
    const v = block[key];
    return typeof v === "string" && v.trim().length > 0 ? v.trim() : undefined;
  };
  const address = str("address");
  const namespace = str("namespace");
  const taskQueue = str("taskQueue");
  const relayPublishUrl = str("relayPublishUrl");
  const allowInsecure = block["allowInsecure"] === true;
  return {
    ...(address !== undefined ? { address } : {}),
    ...(namespace !== undefined ? { namespace } : {}),
    ...(taskQueue !== undefined ? { taskQueue } : {}),
    ...(relayPublishUrl !== undefined ? { relayPublishUrl } : {}),
    ...(allowInsecure ? { allowInsecure } : {}),
  };
}

/**
 * Build the Temporal runner plugin. The provider is constructed LAZILY per boot (a factory over
 * the plugin context) so it reads the merged config's `runners.temporal.*` options + the by-name
 * credential env at resolve time — constructing it creds-free never throws (T5).
 */
export function createTemporalRunnerPlugin(
  options: TemporalDurableProviderOptions = {},
): EverPlugin {
  return definePlugin({
    name: TEMPORAL_RUNNER_PLUGIN_NAME,
    provides: [
      {
        ref: DurableExecutionProviderRef,
        impl: (ctx: PluginContext) => {
          // The kernel's runtime context carries the merged config + env; the loose canonical
          // PluginContext base does not declare them, so narrow STRUCTURALLY (the same pattern the
          // sibling runner plugin uses).
          const rich = ctx as unknown as { config?: unknown; env?: unknown };
          const env =
            typeof rich.env === "object" && rich.env !== null
              ? (rich.env as Record<string, string | undefined>)
              : undefined;
          return createTemporalDurableProvider({
            ...temporalOptionsFromConfig(rich.config),
            ...(env !== undefined ? { env } : {}),
            ...options, // explicit factory options win over config/env defaults
          });
        },
      },
    ],
  });
}

/** The zero-options default plugin instance (`0 add plugin-runner-temporal` installs this). */
const temporalRunnerPlugin: EverPlugin = createTemporalRunnerPlugin();
export default temporalRunnerPlugin;
export { temporalRunnerPlugin };
