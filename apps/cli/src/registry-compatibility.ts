/** 057 FR-010. Interpret only stable version comparisons. Other syntax requires review. */
import { compareSemver } from "./update-check.js";

export function stableRuntimeVersion(value: unknown): value is string {
  return typeof value === "string" && value.length <= 48 &&
    /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(value) &&
    value.split(".").every(n => Number.isSafeInteger(Number(n)));
}

/** The optional service adapter supports stable versions in this range. */
export function providerSupported(version: unknown): version is string {
  return stableRuntimeVersion(version) && version.startsWith("1.") && compareSemver(version, "1.30.0") !== -1;
}

function satisfies(version: string, range: unknown): boolean | undefined {
  if (typeof range !== "string" || range.length > 256 || !range || range.trim() !== range) return;
  const terms = range.split(/ +/);
  if (terms.length > 8) return;
  let ok = true;
  for (const term of terms) {
    const [, op, target] = /^(>=|<=|>|<|=)?([0-9.]+)$/.exec(term) ?? [];
    if (!stableRuntimeVersion(target)) return;
    const cmp = compareSemver(version, target);
    if (cmp === null) return;
    if (!(op === ">=" ? cmp >= 0 : op === "<=" ? cmp <= 0 : op === ">" ? cmp > 0 :
        op === "<" ? cmp < 0 : cmp === 0)) ok = false;
  }
  return ok;
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** Input item IDs have already passed the index validator. Only IDs and counts leave here. */
export function registryCompatibility(
  items: readonly { name: string; meta?: unknown }[], version: string, configured: ReadonlySet<string>,
) {
  if (!stableRuntimeVersion(version)) throw new Error("Expected a stable runtime version such as 1.32.0.");
  const incompatible: string[] = [];
  const unrecognized: string[] = [];
  const setupChanged: string[] = [];
  let declared = 0;
  let unspecified = 0;
  for (const { name, meta } of items) {
    if (meta !== undefined && (!object(meta) || (meta.eve !== undefined && !object(meta.eve)))) {
      unrecognized.push(name);
      continue;
    }
    const info = object(meta) && object(meta.eve) ? meta.eve : {};
    if (info.hidden !== undefined && typeof info.hidden !== "boolean") {
      unrecognized.push(name);
      continue;
    }
    if (configured.has(name) !== (info.hidden === true)) setupChanged.push(name);
    if (info.requires === undefined) { unspecified++; continue; }
    declared++;
    const ok = satisfies(version, info.requires);
    if (ok === undefined) unrecognized.push(name);
    else if (!ok) incompatible.push(name);
  }
  return {
    version, supported: providerSupported(version), declared, unspecified,
    incompatible: incompatible.sort(), unrecognized: unrecognized.sort(), setupChanged: setupChanged.sort(),
  };
}
