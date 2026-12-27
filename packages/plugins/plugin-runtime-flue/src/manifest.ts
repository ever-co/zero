/**
 * @ever-zero/plugin-runtime-flue · manifest.ts — the least-privilege capability facade.
 *
 * Role (044, FR-005/FR-019/FR-021/NFR-002): expose the least-privilege resources the kernel grants —
 *   filesystem rw `ever.output/flue/**` + ro `.ever/**`/`ever.yml`; network EMPTY by default; secrets
 *   BY NAME (e.g. `ANTHROPIC_API_KEY`); the required Flue package allow-list (`@flue/runtime` (+`/node`));
 *   the Node floor. Allow-list, not deny-list; every field defaults to the most-restricted set (P9).
 *
 * The `RuntimeNeeds` grant itself is authored in `hooks/select.ts` as `FLUE_NEEDS` (T027, the single
 *   source of truth that also backs `package.json` `ever.needs`). This module DELEGATES to it (rather
 *   than re-declaring the grant) and additionally surfaces the required Flue packages + the Node floor,
 *   so the exported `flueManifest()` is a functional accessor that can never drift from what the kernel
 *   actually grants — never a throwing stub.
 */

import type { RuntimeNeeds } from "@ever-zero/core";
import { FLUE_NEEDS, FLUE_REQUIRED_PACKAGES, FLUE_NODE_FLOOR } from "./hooks/select.js";

/**
 * The least-privilege resource declaration the plugin asserts at `select`. `network`/`secrets`/
 * `filesystem` are the `RuntimeNeeds` grant (mirrored from {@link FLUE_NEEDS}); `packages` + `nodeFloor`
 * are the boot preconditions `flueSelect` enforces (the required Flue packages + the Node engines floor).
 */
export interface FlueManifest {
  readonly network: readonly string[];
  readonly secrets: readonly string[];
  readonly filesystem: readonly { readonly path: string; readonly mode: "ro" | "rw" }[];
  readonly packages: readonly string[];
  readonly nodeFloor: string;
}

/**
 * Build the least-privilege Flue manifest. DELEGATES to `FLUE_NEEDS` (the single source of truth in
 * `hooks/select.ts`) for the `RuntimeNeeds` grant and reports the required packages + Node floor — so
 * the facade stays in lock-step with what the kernel actually grants (no drift).
 */
export function flueManifest(): FlueManifest {
  const needs: RuntimeNeeds = FLUE_NEEDS;
  return {
    network: needs.network ?? [],
    secrets: needs.secrets ?? [],
    filesystem: needs.filesystem ?? [],
    packages: FLUE_REQUIRED_PACKAGES,
    nodeFloor: FLUE_NODE_FLOOR,
  };
}
