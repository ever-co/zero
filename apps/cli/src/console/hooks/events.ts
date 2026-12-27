/**
 * console/hooks/events — the console hook event set (T038, FR-019).
 *
 * The lifecycle events the `0` console fires over the
 * EXISTING `@ever-zero/kernel` `hookable` bus (§31) — not a parallel event system (NFR-005). Each event
 * name is namespaced (`console:<Event>`) so console hooks coexist with the kernel's lifecycle phases
 * on the same `hookable` instance.
 *
 * RESOLVED: the console hook system exposes the FULL kernel lifecycle event surface
 *  (not a curated subset). The six
 *  cross-vendor names below are the console-facing lifecycle events, each wired onto the one kernel bus.
 */

import type { HookEvent } from "../contracts-v2.js";

/** The six console lifecycle events (the v2 set). */
export const HOOK_EVENTS: readonly HookEvent[] = [
  "SessionStart",
  "UserPromptSubmit",
  "PreToolUse",
  "PostToolUse",
  "Stop",
  "PreCompact",
];

/** Whether a string is one of the known console hook events. */
export function isHookEvent(value: string): value is HookEvent {
  return (HOOK_EVENTS as readonly string[]).includes(value);
}

/** The namespace prefix every console hook key carries (coexists with kernel lifecycle phases). */
export const HOOK_KEY_PREFIX = "console:" as const;

/** The `hookable` key a console event registers under (namespaced to coexist with kernel phases). */
export function hookKey(event: HookEvent): `console:${HookEvent}` {
  return `${HOOK_KEY_PREFIX}${event}`;
}

/**
 * The inverse of {@link hookKey}: recover the {@link HookEvent} from a namespaced bus key, or
 * `undefined` when the key is not a known console hook key. Lets a bus observer attribute a fired
 * key back to its console event without string-fiddling.
 */
export function parseHookKey(key: string): HookEvent | undefined {
  if (!key.startsWith(HOOK_KEY_PREFIX)) return undefined;
  const event = key.slice(HOOK_KEY_PREFIX.length);
  return isHookEvent(event) ? event : undefined;
}
