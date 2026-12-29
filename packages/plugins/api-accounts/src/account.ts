/** 065 FR-006. Each installed account owns its exchanges. The host owns account state. */
import type { AccountBinding, ApiCaller, ApiCredential, WriteCredential } from "@ever-zero/proto-rest";

export type Subject = Omit<ApiCaller, "principal"> & { readonly principal?: string };
export interface Account extends AccountBinding {
  readonly name: string;
  readonly mode: "caller" | "application";
  readonly subject: Subject;
}
export interface Access extends AccountBinding {
  readonly token: string;
  /** UTC milliseconds. */
  readonly expiresAt: number;
}
export interface AccountOptions extends Account {
  /** Check current tenant membership, scopes and authorization generation. */
  current(account: Account): Promise<boolean>;
  /** Exchange through a credential vault. Do not expose a refresh credential to this binding. */
  issue(account: Account, options: { refresh: boolean; signal: AbortSignal }): Promise<Access | undefined>;
  readonly timeoutMs?: number;
}
export interface AccountCredentials {
  readonly read: Exclude<ApiCredential, { mode: "public" }>;
  readonly write: WriteCredential;
  readonly current: () => Promise<boolean>;
}

export function identifier(value: unknown): value is string {
  return typeof value === "string" && !!value.trim() && value.length <= 256 &&
    !/[\x00-\x1f\x7f\ud800-\udfff]/u.test(value);
}

export function accountBinding(options: Account): Account {
  const { mode, name, account, generation } = options;
  const { application, tenant, principal } = options.subject;
  if (!["caller", "application"].includes(mode) || !identifier(name) || !/^[A-Z][A-Z0-9_]{0,127}$/.test(name) ||
      ![account, generation, application, tenant].every(identifier) ||
      (mode === "caller" ? !identifier(principal) : principal !== undefined)) {
    throw new TypeError("Invalid account binding");
  }
  const subject = Object.freeze(mode === "caller" ? { application, tenant, principal } : { application, tenant });
  return Object.freeze({ mode, name, account, generation, subject });
}

function waitFor<T>(work: Promise<T>, signal: AbortSignal): Promise<T | undefined> {
  if (signal.aborted) return Promise.resolve(undefined);
  return new Promise(resolve => {
    const stop = () => resolve(undefined);
    signal.addEventListener("abort", stop, { once: true });
    void work.then(value => resolve(signal.aborted ? undefined : value), stop)
      .finally(() => signal.removeEventListener("abort", stop));
  });
}

/** Share only in-flight exchanges on this exact binding. No persistent token cache. */
export function bindAccount(options: AccountOptions): AccountCredentials {
  const binding = accountBinding(options);
  const { name, mode, account, generation, subject } = binding;
  const { timeoutMs = 10_000 } = options;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000) throw new RangeError("Invalid timeout");
  const current = async () => {
    try { return await options.current(binding) === true; } catch { return false; }
  };
  async function exchange(signal: AbortSignal) {
    for (const refresh of [false, true]) {
      if (signal.aborted || !await current() || signal.aborted) return;
      const result = await options.issue(binding, { refresh, signal });
      if (!result || signal.aborted || result.account !== account || result.generation !== generation ||
          !Number.isSafeInteger(result.expiresAt) || typeof result.token !== "string" ||
          result.token.length > 16_384 || !/^[a-zA-Z0-9._~+\/-]+=*$/.test(result.token)) return;
      if (result.expiresAt > Date.now() + 5000) return { account, generation, token: result.token, expiresAt: result.expiresAt };
    }
  }
  let flight: Promise<Access | undefined> | undefined;
  async function resolve(slot: string, who: Subject, signal: AbortSignal) {
    if (slot !== name || subject.application !== who.application || subject.tenant !== who.tenant ||
        subject.principal !== who.principal || signal.aborted) return;
    if (!flight) {
      const stop = AbortSignal.timeout(timeoutMs);
      flight = waitFor(exchange(stop), stop).finally(() => { flight = undefined; });
    }
    const result = await waitFor(flight, signal);
    if (!result || signal.aborted || !await waitFor(current(), signal) || signal.aborted ||
        result.expiresAt <= Date.now() + 5000) return;
    return result;
  }

  return Object.freeze({
    current,
    read: Object.freeze({ name, mode, resolve: async (slot: string, who: Subject, signal: AbortSignal) =>
      (await resolve(slot, who, signal))?.token }),
    write: Object.freeze({ name, mode, account, generation, resolve }),
  });
}
