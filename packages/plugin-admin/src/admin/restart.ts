/**
 * RestartRequirement — the no-hot-toggle contract of every admin write op
 * (053-plugin-management FR-020, NFR-004; §75.3 resolution decided ONCE at boot).
 *
 * `reboot` is ALWAYS true (the kernel must re-boot to re-resolve selection); `rebake` is
 * additionally required when the change touches a RENDER-AFFECTING layer (a render engine / kit /
 * runtime / materialization / layout change re-shapes baked output). Triggering the restart is
 * the HOST's job — the dashboard surfaces a pending-restart state; the CLI re-boots on the next
 * command (the shipped default of the trigger-ownership clarification, routed to Governance).
 */

import type { RestartRequirement } from '../types.js';

/** The selection layers whose change affects rendered output (⇒ `rebake: true`). */
export const RENDER_AFFECTING_LAYERS: readonly string[] = [
  'render',
  'runtime',
  'materialize',
  'layout',
  'kit',
];

/** Compute the restart a write op requires. NEVER a live toggle (invariant I7). */
export function restartRequirement(context: {
  readonly op: 'enable' | 'disable' | 'configure';
  readonly plugin: string;
  readonly layer?: string;
}): RestartRequirement {
  const rebake = context.layer !== undefined && RENDER_AFFECTING_LAYERS.includes(context.layer);
  return {
    reboot: true,
    rebake,
    reason:
      `${context.op} of ${context.plugin} applies on the next kernel boot` +
      (rebake ? ' and requires a re-bake (a render-affecting layer changed)' : '') +
      ' — resolution is decided once at boot (§75.3); there is no hot-toggle.',
  };
}
