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

import type { GatePass, SandboxLimits, ServerSandbox } from "@ever-zero/core";
import { SandboxNotProvisionedError } from "@ever-zero/core";
import {
  clearedSource, executionBudget, hostedProvider, runIsolated, SCRIPT_PATH,
  type HostedOptions, type HostedProvider,
} from "@ever-zero/sandbox-hosted";
import { toNetworkPolicy } from "./network-policy.js";
import {
  resolveVercelCredentials, missingVercelCredentials, VERCEL_CRED_ENV,
} from "./credentials.js";

export const VERCEL_SANDBOX_BACKEND = "vercel-sandbox" as const;

export interface VercelSandboxApi {
  create(params: {
    timeout?: number;
    networkPolicy?: import("@vercel/sandbox").NetworkPolicy;
    runtime?: string;
    token: string;
    teamId: string;
    projectId: string;
    signal?: AbortSignal;
  }): Promise<VercelSandboxHandle>;
}

export interface VercelSandboxHandle {
  runCommand(
    command: string, args?: string[], opts?: { timeoutMs?: number; signal?: AbortSignal },
  ): Promise<{ exitCode: number }>;
  writeFiles?(files: { path: string; content: Buffer }[], opts?: { signal?: AbortSignal }): Promise<void>;
  stop(opts?: { signal?: AbortSignal }): Promise<unknown>;
}

export interface VercelServerSandboxOptions extends HostedOptions {
  /** Direct host calls retain the optional command factory and liveness probe. */
  readonly command?: (cleared: GatePass) => { command: string; args?: string[] };
  readonly api?: VercelSandboxApi;
  /** A Sandbox image reference, or a legacy runtime selector such as node24. */
  readonly runtime?: string;
}

/** Sandbox SDK 5 selects an image. Accept legacy Node runtime selectors at the plugin boundary. */
const realApi: VercelSandboxApi = {
  async create({ runtime = "node26", ...params }) {
    const { Sandbox } = await import("@vercel/sandbox");
    params.signal?.throwIfAborted();
    const image = runtime.replace(/^node(22|24|26)$/, "vercel/sandbox/node:$1");
    return Sandbox.create({ ...params, image, persistent: false });
  },
};

export function createVercelServerSandbox(
  options: VercelServerSandboxOptions = {},
  defaults?: SandboxLimits,
): ServerSandbox {
  return {
    backend: VERCEL_SANDBOX_BACKEND,
    limits: defaults,
    async run(pass, opts) {
      const ms = executionBudget(pass, opts, defaults);
      const networkPolicy = toNetworkPolicy(opts.egressAllow);
      const env = options.secrets
        ? Object.fromEntries(await Promise.all(Object.values(VERCEL_CRED_ENV).map(async (name) =>
            [name, await options.secrets!.get(name)] as const)))
        : (options.env ?? process.env);
      const credentials = resolveVercelCredentials(env);
      if (!credentials) {
        throw new SandboxNotProvisionedError(
          `@ever-zero/plugin-sandbox-vercel: Vercel Sandbox not provisioned (missing ${missingVercelCredentials(env).join(", ")}). ` +
            "Falling back to the bounded node:vm default.",
        );
      }
      const code = options.codeFor ? clearedSource(options, pass) : undefined;
      const task = code
        ? { command: "node", args: [SCRIPT_PATH] }
        : (options.command?.(pass) ?? { command: "node", args: ["--version"] });
      return runIsolated(ms, async (signal) => {
        const handle = await (options.api ?? realApi).create({
          ...credentials, timeout: ms, networkPolicy, runtime: options.runtime ?? "node26", signal,
        });
        return {
          async execute() {
            if (code) {
              if (!handle.writeFiles) throw new Error("Sandbox cannot accept the cleared artifact.");
              await handle.writeFiles([{ path: SCRIPT_PATH, content: Buffer.from(code) }], { signal });
              signal.throwIfAborted();
            }
            const result = await handle.runCommand(task.command, task.args, { timeoutMs: ms, signal });
            return result.exitCode;
          },
          stop: () => handle.stop({ signal: AbortSignal.timeout(5000) }),
        };
      });
    },
  };
}

/** The active factory must execute the cleared artifact, never a successful liveness probe. */
export function createVercelSandboxProvider(options: VercelServerSandboxOptions = {}): HostedProvider {
  return hostedProvider(VERCEL_SANDBOX_BACKEND, (codeFor, defaults) =>
    createVercelServerSandbox({
      ...options,
      codeFor: codeFor ?? (options.command ? undefined : () => {
        throw new Error("A gate-cleared JavaScript accessor is required.");
      }),
    }, defaults), options.codeFor);
}
