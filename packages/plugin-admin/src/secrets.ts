/**
 * secretDescriptorsFor — derive the value-free secret descriptors of a plugin
 * (053-plugin-management FR-019; 051 `SecretDescriptor` REUSED verbatim; NFR-002; census GAP 5).
 *
 * Authored `ever.secretDescriptors` win; a name-only manifest still yields a minimal descriptor
 * per `needs.secrets` name, and a per-leg secret (e.g. the `publish` leg's token) yields a
 * descriptor carrying `group: '<leg>'` + `optional: true` so a form can show "required only on
 * <leg>". PURE + deterministic. NEVER reads or returns a secret VALUE.
 */

import type { EverManifest, SecretDescriptor } from '@ever-zero/kernel';
import { normalizeNeeds } from './needs.js';

/**
 * The descriptors a secrets form binds to — NAMES + form metadata only (FR-019, NFR-002).
 * Order: authored descriptors first (verbatim), then derived name-only descriptors for any
 * base-needs secret not covered, then per-leg secrets not covered (grouped by leg).
 */
export function secretDescriptorsFor(
  manifest: Pick<EverManifest, 'needs' | 'secretDescriptors'>,
): readonly SecretDescriptor[] {
  const authored = manifest.secretDescriptors ?? [];
  const out: SecretDescriptor[] = [...authored];
  const covered = new Set(authored.map((d) => d.name));

  const canonical = normalizeNeeds(manifest);
  for (const name of canonical.secrets) {
    if (covered.has(name)) continue;
    covered.add(name);
    out.push({ name });
  }
  for (const [leg, slice] of Object.entries(canonical.legs)) {
    for (const name of slice.secrets) {
      if (covered.has(name)) continue;
      covered.add(name);
      // A per-leg secret is required only on the opt-in leg — surfaced via group + optional.
      out.push({ name, group: leg, optional: true, required: false });
    }
  }
  return out;
}
