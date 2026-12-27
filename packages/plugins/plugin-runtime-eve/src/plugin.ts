/**
 * @ever-zero/plugin-runtime-eve · plugin.ts — the manifest + `provides` wiring (035 + 043).
 *
 * `definePlugin(...)` PROVIDES the @ever-zero/core `AgentRuntimeRef` token (id `@ever-zero/core:agent-runtime`)
 *   with the Eve `RuntimeProvider`, so selecting `eve` / `@ever-zero/plugin-runtime-eve` /
 *   `ever-plugin-runtime-eve` in `ever.yml` `providers.agent` activates the Eve integration. Exactly
 *   one runtime wins per environment (§32); selecting Eve replaces the native runtime with NO edit to
 *   @ever-zero/core or any other plugin (P8). The plugin MINTS NOTHING — it provides the LANDED core token,
 *   exactly how `@ever-zero/runtime-native` provides the same seam (the cosmetic `ever.runtime` @ever-zero/plugin
 *   mirror is NOT bound).
 *
 * OPT-IN ONLY: this plugin is NOT in any default plugin set; omitting its token leaves the native
 *   runtime as the zero-config default (OSS-only-defaults; NFR-001/NFR-004). Eve is named here ONLY as
 *   an integration (043 is an integration spec).
 *
 * FR/CON: FR-001 (provide the runtime seam), FR-002/FR-015 (additive — only `provides`), FR-016/P9
 *   (least-privilege `needs` in package.json `ever.needs`; secrets by name). Constitution P8.
 *
 * THIS UNIT (U1 — setup): the `definePlugin` value + the `provides` registration are real (so
 *   `plugin.test.ts` can assert the seam), but the runtime factory builds the NotImplemented-stub
 *   `EveRuntimeProvider` until later units land behavior.
 */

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
