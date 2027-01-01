/**
 * Optional E2B server execution (§58.2, 054 I12, 057 FR-005).
 * Installation does no work. Only a provisioned, policy-cleared call loads the SDK.
 */
import type { SandboxLimits, ServerSandbox } from "@ever-zero/core";
import { definePlugin, defineToken, SandboxProviderRef } from "@ever-zero/plugin";
import {
  clearedSource, exactHosts, executionBudget, hostedProvider, readSecret, runIsolated,
  SCRIPT_COMMAND, SCRIPT_PATH, type HostedOptions, type HostedProvider,
} from "@ever-zero/sandbox-hosted";

export const ServerSandboxE2BRef = defineToken<ServerSandbox>("ever.sandbox.e2b");

export function createE2BServerSandbox(options: HostedOptions = {}, defaults?: SandboxLimits): ServerSandbox {
  return {
    backend: "e2b",
    limits: defaults,
    async run(pass, opts) {
      const ms = executionBudget(pass, opts, defaults);
      const hosts = exactHosts(opts.egressAllow);
      const apiKey = await readSecret(options, "E2B_API_KEY");
      const code = clearedSource(options, pass);
      return runIsolated(ms, async (signal) => {
        const { Sandbox, ALL_TRAFFIC } = await import("e2b");
        signal.throwIfAborted();
        const sandbox = await Sandbox.create({
          apiKey,
          apiUrl: "https://api.e2b.app",
          domain: "e2b.app",
          sandboxUrl: "https://sandbox.e2b.app",
          debug: false,
          timeoutMs: ms,
          requestTimeoutMs: ms,
          signal,
          network: {
            allowPublicTraffic: false,
            exposeLocalhostPorts: false,
            // A domain grant would otherwise open an extra unrestricted DNS destination.
            dnsServers: [],
            denyOut: [ALL_TRAFFIC],
            ...(hosts.length ? { allowOut: hosts } : {}),
          },
        });
        return {
          async execute() {
            await sandbox.files.write(SCRIPT_PATH, code, { signal });
            signal.throwIfAborted();
            const result = await sandbox.commands.run(SCRIPT_COMMAND, {
              timeoutMs: ms,
              retainOutput: false,
              signal,
            });
            return result.exitCode;
          },
          stop: () => sandbox.kill({ requestTimeoutMs: 5000 }),
        };
      });
    },
  };
}

export function createE2BSandboxProvider(options: HostedOptions = {}): HostedProvider {
  return hostedProvider("e2b", (codeFor, defaults) =>
    createE2BServerSandbox({ ...options, codeFor }, defaults), options.codeFor);
}

export const sandboxE2BPlugin = definePlugin({
  name: "@ever-zero/plugin-sandbox-e2b",
  provides: [
    { ref: SandboxProviderRef, impl: () => createE2BSandboxProvider() },
    { ref: ServerSandboxE2BRef, impl: () => createE2BServerSandbox() },
  ],
});

export default sandboxE2BPlugin;
