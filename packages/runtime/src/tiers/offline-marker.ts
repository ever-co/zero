/**
 * Did the creds-free OFFLINE provider produce this Agent output? (050 FR-028 — the `offline-agent`
 * degradation.)
 *
 * Both shipped offline floors mark their Output on the WRAPPER, not inside the plan: `meta.offline:
 * true` (the CLI's `OfflineAgent`, @ever-zero/provider-ai-sdk's offline provider) and/or a provenance entry
 * whose `source` is `ever:offline-provider`. The tiers read only `.plan`, so the marker is lost unless
 * it is read here, at the tier boundary, from the raw output. Pure; never throws.
 */

/** The offline provider's provenance marker (mirror of `@ever-zero/provider-ai-sdk`'s `OFFLINE_PROVENANCE_SOURCE`). */
export const OFFLINE_PROVENANCE_SOURCE = "ever:offline-provider";

/**
 * True when a raw Agent output carries the offline marker (`meta.offline` or the provenance source) —
 * on the item itself, or on its nested `output` (an Output wrapped next to the plan). Only items the
 * tiers already accept as a plan (`ir` / `plan`) reach a render, so the marker counts on those.
 */
export function isOfflineOutput(raw: unknown): boolean {
  if (raw === null || typeof raw !== "object") return false;
  const nested = (raw as Record<string, unknown>)["output"];
  if (nested !== null && typeof nested === "object" && markedOffline(nested as Record<string, unknown>)) return true;
  return markedOffline(raw as Record<string, unknown>);
}

function markedOffline(o: Record<string, unknown>): boolean {
  const meta = o["meta"];
  if (meta !== null && typeof meta === "object" && (meta as Record<string, unknown>)["offline"] === true) return true;
  const provenance = o["provenance"];
  return (
    Array.isArray(provenance) &&
    provenance.some(
      (p) => p !== null && typeof p === "object" && (p as Record<string, unknown>)["source"] === OFFLINE_PROVENANCE_SOURCE,
    )
  );
}
