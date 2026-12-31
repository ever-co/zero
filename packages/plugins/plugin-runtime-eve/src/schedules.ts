/**
 * @ever-zero/plugin-runtime-eve · schedules.ts — surface Eve schedules via the 035 ScheduleFacet (043).
 *
 * Role: surface Eve's schedules as 035 `ScheduleDescriptor`s — Ever Zero-supervised firing in subprocess
 *   (the native scheduled-task runner), host-fired (and HONESTLY reported as host-fired) in
 *   attach/remote. A schedule that cannot be Ever Zero-fired in the current mode is reported as such via
 *   capabilities, never faked (CL-4).
 *
 * FR/CON: FR-009/FR-013 (schedules per mode; honest reporting), CL-4 (schedules under attach/remote).
 *
 * THIS UNIT (U6 — channels/schedules/connections): `eveScheduleDescriptors` surfaces the declared
 *   schedules (name+cron) as 035 `ScheduleDescriptor`s in EVERY mode — never silently dropped (FR-013).
 *   The firing OWNER is reported by {@link capabilitiesFor} per CL-4 (subprocess ⇒ Ever Zero-supervised
 *   Nitro firing; attach/remote ⇒ host-fired-reported) — the descriptor list is the same shape across
 *   modes (the schedule is HONESTLY present even when Ever Zero does not fire it). Pure over the resolved
 *   {@link EveConfig} (creds-free, deterministic).
 */

import type { ScheduleDescriptor } from "@ever-zero/core";
import type { EveConfig } from "./config.js";

/**
 * The 035 `ScheduleFacet`-shaped descriptors for the schedules declared in config (root-only; opt-in).
 * Surfaced in EVERY mode — a schedule is HONESTLY present even under attach/remote where the host (not
 * Ever Zero) fires it (CL-4; the firing owner is on the capabilities descriptor). No schedules declared ⇒
 * an empty list (never faked). Returns a frozen array, deterministic for identical config.
 */
export function eveScheduleDescriptors(config: EveConfig): readonly ScheduleDescriptor[] {
  // TODO(CL-4, docs/specs/043-plugin-runtime-eve/research.md, schedules under attach/remote):
  //   declared schedules are surfaced as descriptors in EVERY run mode — never silently dropped. The
  //   firing OWNER differs by mode and is reported by `capabilitiesFor` (subprocess ⇒ Ever Zero-supervised,
  //   attach/remote ⇒ host), NOT here. Revisit if the seam ever lets the plugin fire under attach.
  const declared = config.schedules ?? [];
  const descriptors = declared.map((s) =>
    Object.freeze({ name: s.name, cron: s.cron, ...(s.timezone ? { timezone: s.timezone } : {}) } satisfies ScheduleDescriptor),
  );
  return Object.freeze(descriptors);
}
