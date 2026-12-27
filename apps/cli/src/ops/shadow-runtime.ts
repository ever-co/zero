/**
 * ops/shadow-runtime — resolve the booted `@ever-zero/shadow` plugin's runtime bundle from the kernel
 * registry (014-shadow-mode; T044/T055/T056 integration; NFR-008).
 *
 * The `0 shadow promote|progress|demote` verbs read the SAME durable corpus + parity series the
 * shadow proxy/observe loop persisted to. When the deployment selects the `shadow` plugin (ever.yml),
 * the kernel boots it and binds the `ShadowRuntime` bundle (the per-tenant `ShadowStorage` + a
 * `CutoverController` factory) behind {@link ShadowRuntimeRef}. This helper resolves THAT ref from
 * `ctx.resolved`'s registry — TOKEN-RESOLVED, never a string lookup, never a direct vendor wire at the
 * call site (Principle 8 / NFR-008). It mirrors `kernel-bridge.resolveAgent`: a miss (no shadow plugin
 * selected, or boot skipped) returns `null` so the verb DEGRADES CLEANLY to its empty in-memory default
 * (the prior surface behavior) instead of failing — the integration is strictly additive.
 */

import type { ProviderRef as KernelProviderRef } from "@ever-zero/kernel";
import { ShadowRuntimeRef, type ShadowRuntime } from "@ever-zero/shadow";
import type { CommandContext } from "../kernel-bridge.js";

/**
 * Resolve the booted `@ever-zero/shadow` runtime bundle from a command context, or `null` when no shadow
 * plugin is bound (boot skipped / outside an Ever Zero repo / the `shadow` token not selected). The
 * `@ever-zero/shadow` `ShadowRuntimeRef` is a `@ever-zero/plugin` `ProviderRef`; the kernel registry resolves
 * against its own structurally-equivalent `ProviderRef` brand (both name the same nominal token id) —
 * we annotate the token as the kernel's ref so `resolve<ShadowRuntime>` infers the concrete return type
 * rather than `unknown` (the same bridge `kernel-bridge.resolveAgent` performs for the Agent ref).
 */
export function resolveShadowRuntime(ctx: CommandContext): ShadowRuntime | null {
  const resolved = ctx.resolved;
  if (!resolved || typeof resolved.registry?.resolve !== "function") return null;
  const ref = ShadowRuntimeRef as unknown as KernelProviderRef<ShadowRuntime>;
  try {
    return resolved.registry.resolve(ref);
  } catch {
    // PROVIDER_UNRESOLVED — the `shadow` plugin was not selected/bound. The verb falls back to its
    // empty in-memory default (the prior surface behavior); the integration is strictly additive.
    return null;
  }
}
