/**
 * console/hooks/bus-bridge — register console hooks onto the EXISTING kernel bus (T038, NFR-005).
 *
 * Console hooks MUST register onto the existing `@ever-zero/kernel` `hookable` instance (the substrate
 * that already powers the lifecycle bus) — NOT a parallel event system (NFR-005, §70.2 "reuses
 * existing kernel bus"). The bridge accepts the bus instance and registers each `ConsoleHook` under
 * its namespaced key; firing an event dispatches through the SAME bus.
 *
 * The bridge is typed against a minimal structural `HookableBus` surface so it works against the
 * kernel's `LifecycleBus.hookable` getter without the CLI importing a second copy of `hookable`.
 */

import type { ConsoleHook, HookContext, HookEvent } from "../contracts-v2.js";
import { hookKey } from "./events.js";

/** The minimal hookable surface the bridge needs — satisfied by `@ever-zero/kernel`'s `hookable`. */
export interface HookableBus {
  hook(name: string, fn: (...args: never[]) => unknown): unknown;
  callHook(name: string, ...args: unknown[]): Promise<unknown>;
}

/**
 * Bridge console hooks onto the existing kernel bus. Holds NO event store of its own — it is a thin
 * adapter over the one bus instance (NFR-005). The PreToolUse decision aggregation lives in
 * decision.ts; this bridge only registers + dispatches.
 */
export class ConsoleHookBridge {
  constructor(private readonly bus: HookableBus) {}

  /** Register a console hook onto the existing bus under its namespaced key. */
  register(hook: ConsoleHook): void {
    this.bus.hook(hookKey(hook.event), ((ctx: HookContext) => hook.run(ctx)) as (...a: never[]) => unknown);
  }

  /** Register many hooks at once. */
  registerAll(hooks: readonly ConsoleHook[]): void {
    for (const hook of hooks) this.register(hook);
  }

  /** Fire a non-decision event (SessionStart, UserPromptSubmit, PostToolUse, Stop, PreCompact). */
  async fire(event: HookEvent, ctx: Omit<HookContext, "event">): Promise<void> {
    await this.bus.callHook(hookKey(event), { event, ...ctx });
  }
}
