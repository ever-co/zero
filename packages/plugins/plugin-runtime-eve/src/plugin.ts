/** 035, 043, 056. Register an optional service runtime through the shared token. */

import { definePlugin } from "@ever-zero/plugin";
import type { ProviderRegistration } from "@ever-zero/plugin";
// The token the plugin provides is the @ever-zero/core runtime token (NOT the @ever-zero/plugin mirror) —
// exactly how @ever-zero/runtime-native provides the same seam.
import { AgentRuntimeRef } from "@ever-zero/core";
import type { RuntimeCtx } from "@ever-zero/core";

import { createEveRuntime } from "./runtime.js";

/** This package's name token (the integration plugin's identity; FR-001). */
export const PLUGIN_NAME = "@ever-zero/plugin-runtime-eve";

/**
 * The single `provides` entry: the runtime token → the Eve `RuntimeProvider` (one winner, §32). The
 * kernel passes the (least-privilege) boot context; the factory resolves the run mode once at boot.
 * `singleton` — the service is booted once, never re-decided per request (§75.3).
 */
export const eveRuntimeProvider: ProviderRegistration = {
  ref: AgentRuntimeRef,
  impl: (ctx: unknown) => createEveRuntime(ctx as RuntimeCtx),
  lifetime: "singleton",
};

/**
 * The plugin value the kernel loads. `provides` the runtime token (FR-001); the least-privilege
 * `needs` is declared in package.json `ever.needs` and granted by the kernel (P9, FR-016). NOT added
 * to any default set — opt-in only (NFR-001/NFR-004).
 */
export const plugin = definePlugin({
  name: PLUGIN_NAME,
  provides: [eveRuntimeProvider],
});
