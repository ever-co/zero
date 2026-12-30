/** 070 · One request-scoped snapshot of server preferences. */
export interface ReleaseScope {
  readonly application: string;
  readonly tenant: string;
  readonly environment: string;
  readonly targetingKey?: string;
}
export type Setting = { readonly key: string; readonly source: string } & (
  | { readonly kind: "boolean"; readonly fallback: boolean }
  | { readonly kind: "variant"; readonly fallback: string; readonly variants: readonly string[] }
  | { readonly kind: "integer"; readonly fallback: number; readonly min: number; readonly max: number }
);
export interface ReleaseSource {
  /** Return undefined for an absent key. Throw for provider failures. */
  read(setting: Setting, scope: ReleaseScope, signal: AbortSignal): unknown | Promise<unknown>;
}
export type Reason = "resolved" | "missing" | "invalid" | "unavailable" | "cancelled";
export type Snapshot<S extends readonly Setting[]> = {
  readonly [D in S[number] as D["key"]]: {
    readonly value: D extends { kind: "variant"; variants: readonly (infer V)[] } ? V :
      D extends { kind: "boolean" } ? boolean : number;
    readonly reason: Reason;
  };
};
export function localValues(values: Readonly<Record<string, unknown>>): ReleaseSource {
  const saved = new Map(Object.entries(values));
  return { read: setting => saved.get(setting.key) };
}

const name = (s: unknown): s is string => typeof s === "string" && /^[a-z][a-z0-9_-]{0,62}$/.test(s);
function accepts(d: Setting, value: unknown): value is string | number | boolean {
  switch (d.kind) {
    case "boolean": return typeof value === "boolean";
    case "variant": return typeof value === "string" && d.variants.includes(value);
    case "integer": return typeof value === "number" && Number.isSafeInteger(value) && value >= d.min && value <= d.max;
    default: return false;
  }
}
function copy(d: Setting): Setting {
  const { key, source } = d;
  if (!name(key) || !name(source) || !accepts(d, d.fallback)) throw new TypeError("Invalid setting");
  switch (d.kind) {
    case "variant": {
      const variants = Object.freeze([...d.variants]);
      if (!Array.isArray(d.variants) || variants.length > 32 || !variants.every(name) ||
          new Set(variants).size !== variants.length) throw new TypeError("Invalid variants");
      return Object.freeze({ key, source, kind: d.kind, fallback: d.fallback, variants });
    }
    case "integer":
      if (!Number.isSafeInteger(d.min) || !Number.isSafeInteger(d.max)) throw new TypeError("Invalid bounds");
      return Object.freeze({ key, source, kind: d.kind, fallback: d.fallback, min: d.min, max: d.max });
    case "boolean": return Object.freeze({ key, source, kind: d.kind, fallback: d.fallback });
  }
}
export async function evaluateRelease<const S extends readonly Setting[]>(
  settings: S, context: ReleaseScope, sources: Readonly<Record<string, ReleaseSource>>,
  options: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<Snapshot<S>> {
  const { application, tenant, environment, targetingKey } = context;
  const valid = (s: unknown) => typeof s === "string" && /^[A-Za-z0-9_.-]{1,128}$/.test(s);
  const timeout = options.timeoutMs ?? 1000;
  if (!Array.isArray(settings) || settings.length > 64 || ![application, tenant, environment].every(valid) ||
      (targetingKey !== undefined && !valid(targetingKey)) || !Number.isInteger(timeout) || timeout < 1 || timeout > 60_000)
    throw new TypeError("Invalid release request");
  const scope = Object.freeze({ application, tenant, environment, ...(targetingKey ? { targetingKey } : {}) });
  const plan = Array.from(settings, copy);
  if (new Set(plan.map(d => d.key)).size !== plan.length) throw new TypeError("Duplicate setting");
  const registry = new Map(Object.entries(sources));
  const deadline = AbortSignal.timeout(timeout);
  const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
  const snapshot = Object.create(null);
  for (const d of plan) {
    const source = registry.get(d.source);
    let value = d.fallback;
    let reason: Reason = signal.aborted ? "cancelled" : "unavailable";
    if (source && !signal.aborted) {
      // Providers need not support AbortSignal. Stop waiting even for those clients.
      let interrupt!: () => void;
      const cancellation = new Promise<never>((_, reject) => {
        interrupt = () => reject(new Error("Cancelled"));
        signal.addEventListener("abort", interrupt, { once: true });
      });
      try {
        const candidate = await Promise.race([cancellation, Promise.resolve().then(() => {
          signal.throwIfAborted();
          return source.read(d, scope, signal);
        })]);
        signal.throwIfAborted();
        if (accepts(d, candidate)) { value = candidate; reason = "resolved"; }
        else reason = candidate === undefined ? "missing" : "invalid";
      } catch {
        reason = signal.aborted ? "cancelled" : "unavailable";
      } finally {
        signal.removeEventListener("abort", interrupt);
      }
    }
    snapshot[d.key] = Object.freeze({ value, reason });
  }
  return Object.freeze(snapshot);
}
