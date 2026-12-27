/**
 * The Vercel Sandbox server host — an ephemeral Firecracker microVM behind the ServerSandbox seam (026).
 * @ever-zero/plugin-sandbox-vercel · src/host.ts
 *
 * Design anchors: §58.2 (the server-sandbox tier = a Vercel Sandbox Firecracker microVM for
 * heavy/untrusted server-side runs — build steps, data transforms, the eval harness). Appendix F
 * (egress-firewalled, no ambient authority). FR-005: "run code in an EPHEMERAL Firecracker microVM
 * with an EGRESS FIREWALL locked to the active profile's allowlisted hosts and a HARD TIMEOUT, after
 * which the microVM is torn down."
 *
 * This IMPLEMENTS the `@ever-zero/core` `ServerSandbox` seam (NFR-005) by wrapping `@vercel/sandbox`. It does
 * NOT redefine the seam. The backend it reports is `'vercel-sandbox'`. It is SWAPPABLE: the creds-free
 * default is @ever-zero/core's bounded `node:vm` sandbox (`createDefaultServerSandbox`), and this microVM
 * backend is selected ONLY when its dependency is installed + provisioned (`VERCEL_TOKEN` +
 * `VERCEL_TEAM_ID` + `VERCEL_PROJECT_ID`). When NOT provisioned, `run()` throws the typed
 * {@link SandboxNotProvisionedError} so the caller degrades to the bounded default — it NEVER fakes a
 * run (Constitution P6: an un-runnable input falls back, it does not "succeed" without executing).
 *
 * The gate has ALREADY cleared the input — every method consumes a {@link GatePass} (FR-002, NFR-002).
 */

import type { GatePass, Host, ServerSandbox, ServerSandboxResult } from "@ever-zero/core";
import { SandboxNotProvisionedError } from "@ever-zero/core";
import { toNetworkPolicy } from "./network-policy.js";
import {
  resolveVercelCredentials,
  missingVercelCredentials,
  type VercelSandboxCredentials,
} from "./credentials.js";

/** The backend this host reports through the seam (NFR-005). */
export const VERCEL_SANDBOX_BACKEND = "vercel-sandbox" as const;

/** The minimal `@vercel/sandbox` surface this host depends on (kept narrow + injectable for tests). */
export interface VercelSandboxApi {
  create(params: {
    timeout?: number;
    networkPolicy?: import("@vercel/sandbox").NetworkPolicy;
    runtime?: string;
    token: string;
    teamId: string;
    projectId: string;
  }): Promise<VercelSandboxHandle>;
}

/** The subset of a created Vercel `Sandbox` instance this host drives. */
export interface VercelSandboxHandle {
  runCommand(
    command: string,
    args?: string[],
    opts?: { timeoutMs?: number; signal?: AbortSignal },
  ): Promise<{ exitCode: number }>;
  stop(opts?: { signal?: AbortSignal }): Promise<unknown>;
}

/** Options for {@link createVercelServerSandbox}. */
export interface VercelServerSandboxOptions {
  /**
   * How to obtain the runnable command for a {@link GatePass}. DEFAULT: run `node --version` (a benign
   * liveness probe inside the microVM). In production this returns the cleared artifact's run command
   * (e.g. `{ command: "node", args: ["build.js"] }`). The GatePass proves the gate ran first (FR-002).
   */
  readonly command?: (cleared: GatePass) => { command: string; args?: string[] };
  /**
   * The `@vercel/sandbox` API. DEFAULT: the real `Sandbox` from `@vercel/sandbox` (loaded lazily). A
   * test injects a fake to drive the seam logic (egress mapping, teardown, timeout classification)
   * creds-free without standing up a real microVM.
   */
  readonly api?: VercelSandboxApi;
  /** The microVM runtime image. DEFAULT `'node24'`. */
  readonly runtime?: string;
  /** Override the environment creds are read from (tests). DEFAULT `process.env`. */
  readonly env?: Readonly<Record<string, string | undefined>>;
}

/** Lazily load the real `@vercel/sandbox` `Sandbox` class, adapted to {@link VercelSandboxApi}. */
/* v8 ignore start -- LIVE-gated: this dynamically imports the real `@vercel/sandbox` SDK and would
   stand up a real Firecracker microVM (needs Vercel creds + network). Every creds-free test injects a
   fake `api` via `options.api`, so the default real-API loader is never invoked in-process (FR-005). */
async function loadRealApi(): Promise<VercelSandboxApi> {
  const { Sandbox } = await import("@vercel/sandbox");
  return {
    async create(params): Promise<VercelSandboxHandle> {
      // `Sandbox.create` returns `Sandbox & AsyncDisposable`; we use only runCommand + stop.
      const sandbox = await Sandbox.create(params);
      return sandbox as unknown as VercelSandboxHandle;
    },
  };
}
/* v8 ignore stop */

/**
 * Construct the Vercel Sandbox {@link ServerSandbox} (the §58.2 server tier). It satisfies the contract:
 * runs only a {@link GatePass}, in an ephemeral Firecracker microVM, egress-firewalled to `egressAllow`
 * (the profile network allowlist → a `NetworkPolicy`, fail-closed `deny-all` when empty), hard-timed-out,
 * and TORN DOWN after the run (`stop()` in a `finally`). The `backend` is `'vercel-sandbox'`.
 *
 * When creds are absent, `run()` throws {@link SandboxNotProvisionedError} (typed-pending) — the caller
 * degrades to the bounded `node:vm` default; this host never fakes a microVM run.
 */
export function createVercelServerSandbox(
  options: VercelServerSandboxOptions = {},
): ServerSandbox {
  const env = options.env ?? process.env;
  const commandFor = options.command ?? (() => ({ command: "node", args: ["--version"] }));
  const runtime = options.runtime ?? "node24";

  return {
    backend: VERCEL_SANDBOX_BACKEND,
    async run(
      cleared: GatePass,
      opts: { egressAllow: readonly Host[]; hardTimeoutMs: number },
    ): Promise<ServerSandboxResult> {
      const creds: VercelSandboxCredentials | undefined = resolveVercelCredentials(env);
      if (!creds) {
        // Typed-pending: NOT provisioned. Throw so the caller degrades to the bounded default — never a
        // faked `{ ok: true }` for a run that did not happen (Constitution P6, FR-005).
        throw new SandboxNotProvisionedError(
          `@ever-zero/plugin-sandbox-vercel: Vercel Sandbox not provisioned (missing ${missingVercelCredentials(env).join(", ")}). ` +
            `Falling back to the bounded node:vm default.`,
        );
      }

      const networkPolicy = toNetworkPolicy(opts.egressAllow); // FR-005 egress firewall (fail-closed).
      const hardTimeoutMs = Math.max(1, Math.floor(opts.hardTimeoutMs));
      // Resolve the sandbox API: the injected fake (tests) or the real lazily-loaded SDK (production).
      // An explicit if/else (rather than `?? (await ...)`) keeps v8's async-coverage map of the
      // create→run continuation accurate — an un-taken `await` inside a `??` mis-maps the lines below.
      let api: VercelSandboxApi;
      if (options.api) {
        api = options.api;
        /* v8 ignore start -- LIVE-gated: the else arm loads the real `@vercel/sandbox` SDK (needs
           Vercel creds + a real microVM). Every creds-free test injects `options.api`, so this arm is
           never taken in-process (FR-005). */
      } else {
        api = await loadRealApi();
      }
      /* v8 ignore stop */

      // Create the ephemeral microVM with the egress firewall + the hard timeout (FR-005).
      const createParams = { timeout: hardTimeoutMs, networkPolicy, runtime, token: creds.token, teamId: creds.teamId, projectId: creds.projectId };
      let handle: VercelSandboxHandle | undefined;
      try {
        handle = await api.create(createParams);

        const { command, args } = commandFor(cleared);
        const finished = await handle.runCommand(command, args, { timeoutMs: hardTimeoutMs });

        // A non-zero exit is a failed run; we do not "trust" a microVM result regardless (§58.2). A
        // timeout/firewall hit surfaces as a SIGKILL → non-zero exit OR a throw (caught below).
        return { ok: finished.exitCode === 0, terminated: false };
      } catch (err) {
        // A hard-timeout (SIGKILL) or an egress-firewall block surfaces here as a thrown error. Classify
        // it as a TERMINATION — reported, never trusted (FR-005 edge case, §58.2).
        return { ok: false, terminated: isTerminationError(err) };
      } finally {
        // ALWAYS tear the microVM down after the run (FR-005: "torn down after the run"). A stop failure
        // is swallowed — the run's result already stands and the microVM is ephemeral regardless.
        try {
          await handle?.stop();
        } catch {
          /* the microVM may already be gone (timed out / killed) — ignore */
        }
      }
    },
  };
}

/**
 * Whether a thrown value is a hard-timeout / egress-firewall termination (vs an ordinary error). We
 * classify by message (the SDK surfaces a timeout as a killed-process error and a firewall block as a
 * network error). Conservative: anything mentioning timeout/killed/SIGKILL/network/firewall is a
 * termination; everything else is a non-terminated failure.
 */
function isTerminationError(err: unknown): boolean {
  const message =
    err !== null && typeof err === "object" && "message" in err
      ? String((err as { message?: unknown }).message ?? "")
      : String(err);
  const m = message.toLowerCase();
  return (
    m.includes("timeout") ||
    m.includes("timed out") ||
    m.includes("killed") ||
    m.includes("sigkill") ||
    m.includes("firewall") ||
    m.includes("network") ||
    m.includes("egress")
  );
}
