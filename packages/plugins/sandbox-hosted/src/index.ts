/**
 * Hosted execution policy shared by isolated server plugins (§58.2, 054 I12, 057 FR-005).
 * This package depends only on the server contract. Providers own credentials and SDKs.
 */
import type {
  GatePass, Host, SandboxLimits, SandboxProvider, ServerSandbox, ServerSandboxResult,
} from "@ever-zero/core";
import { SandboxNotProvisionedError } from "@ever-zero/core";

export type ClearedJs = (pass: GatePass) => string;

export interface HostedOptions {
  readonly codeFor?: ClearedJs;
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** An injected secrets provider is authoritative, even when it returns undefined. */
  readonly secrets?: { get(name: string): string | undefined | Promise<string | undefined> };
}

export interface HostedProvider extends SandboxProvider {
  withClearedJs(codeFor: ClearedJs): HostedProvider;
}

export function hostedProvider(
  backend: string,
  factory: (codeFor?: ClearedJs, defaults?: SandboxLimits) => ServerSandbox,
  codeFor?: ClearedJs,
): HostedProvider {
  return {
    backend,
    create: (defaults) => factory(codeFor, defaults),
    withClearedJs: (accessor) => hostedProvider(backend, factory, accessor),
  };
}

export async function readSecret(options: HostedOptions, name: string): Promise<string> {
  const value = options.secrets
    ? await options.secrets.get(name)
    : (options.env ?? process.env)[name];
  if (!value?.trim()) throw new SandboxNotProvisionedError(`Missing ${name} for isolated execution.`);
  return value.trim();
}

/** Accept literal DNS names only. A comma, mask or wildcard changes some providers' rule syntax. */
export function exactHosts(allow: readonly Host[]): string[] {
  const hosts = new Set<string>();
  for (const raw of allow) {
    const host = raw.trim();
    if (!host) continue;
    if (host.length > 253 || host.split(".").some((part) =>
      !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part)) ||
      /^[0-9.]+$/.test(host)) {
      throw new Error("Unsupported sandbox egress host. Use exact DNS names.");
    }
    hosts.add(host);
  }
  return [...hosts];
}

export function executionBudget(
  cleared: GatePass,
  opts: Parameters<ServerSandbox["run"]>[1],
  defaults?: SandboxLimits,
): number {
  if (cleared?.ok !== true || !Array.isArray(cleared.manifest?.deps)) {
    throw new Error("Sandbox execution requires a GatePass.");
  }
  // Tighten defaults only. No conversion to a provider's unlimited zero sentinel.
  let ms = opts.hardTimeoutMs;
  for (const limits of [defaults, opts.limits]) {
    if (!limits) continue;
    if (limits.memoryMb !== undefined || limits.cpuMs !== undefined || limits.maxOutputBytes !== undefined) {
      throw new Error("This hosted sandbox cannot guarantee the requested resource caps.");
    }
    ms = Math.min(ms, limits.timeoutMs ?? ms);
  }
  if (!Number.isFinite(ms) || ms > 2_147_483_647) throw new RangeError("Invalid sandbox deadline.");
  return Math.max(1, Math.floor(ms));
}

/** Source crosses the SDK's file interface verbatim, never a shell or argv. */
export function clearedSource(options: HostedOptions, pass: GatePass): string {
  const code = options.codeFor?.(pass);
  if (!code?.trim()) throw new Error("A gate-cleared JavaScript accessor is required.");
  return code;
}

export const SCRIPT_PATH = "/tmp/ever-zero.cjs";
export const SCRIPT_COMMAND = `node ${SCRIPT_PATH} >/dev/null 2>&1`;

export interface IsolatedRun {
  execute(): Promise<number>;
  stop(): Promise<unknown>;
}

const TERMINATED = { ok: false, terminated: true } as const;

export function isTerminationError(err: unknown): boolean {
  const message = err && typeof err === "object" && "message" in err ? err.message : err;
  return /timeout|timed out|deadline|abort|killed|sigkill|egress|network|firewall|denied|blocked/i.test(String(message));
}

/**
 * Deadline covers provisioning and execution. If creation resolves late, stop the
 * instance without executing. If a command stalls, do not wait for it to finish
 * before stopping. Provider-side limits backstop cancellation if the host exits.
 */
export async function runIsolated(
  ms: number,
  create: (signal: AbortSignal) => Promise<IsolatedRun>,
): Promise<ServerSandboxResult> {
  const abort = new AbortController();
  let active: IsolatedRun | undefined;
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<typeof TERMINATED>((resolve) => {
    timer = setTimeout(() => {
      abort.abort();
      resolve(TERMINATED);
    }, ms);
  });
  const work = async (): Promise<ServerSandboxResult> => {
    const run = await create(abort.signal);
    if (abort.signal.aborted) {
      await run.stop();
      return TERMINATED;
    }
    active = run;
    const exitCode = await run.execute();
    return { ok: exitCode === 0, terminated: exitCode === 137 };
  };
  try {
    return await Promise.race([timeout, work()]);
  } catch (error) {
    if (error instanceof SandboxNotProvisionedError) throw error;
    return { ok: false, terminated: abort.signal.aborted || isTerminationError(error) };
  } finally {
    clearTimeout(timer!);
    // Each adapter limits its stop request separately. Cleanup errors must not leak SDK payloads.
    try {
      await active?.stop();
    } catch {
      // The service may already have reclaimed the instance after its TTL.
    }
  }
}
