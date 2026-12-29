/**
 * Optional Daytona server execution (§58.2, 054 I12, 057 FR-005).
 * Installation does no work. Only a provisioned, policy-cleared call loads the SDK.
 */
import type { SandboxLimits, ServerSandbox } from "@ever-zero/core";
import { definePlugin, defineToken, SandboxProviderRef } from "@ever-zero/plugin";
import {
  clearedSource, exactHosts, executionBudget, hostedProvider, readSecret, runIsolated,
  SCRIPT_COMMAND, SCRIPT_PATH, type HostedOptions, type HostedProvider,
} from "@ever-zero/sandbox-hosted";

export const ServerSandboxDaytonaRef = defineToken<ServerSandbox>("ever.sandbox.daytona");

export function createDaytonaServerSandbox(options: HostedOptions = {}, defaults?: SandboxLimits): ServerSandbox {
  return {
    backend: "daytona",
    limits: defaults,
    async run(pass, opts) {
      const ms = executionBudget(pass, opts, defaults);
      const hosts = exactHosts(opts.egressAllow);
      const apiKey = await readSecret(options, "DAYTONA_API_KEY");
      const code = clearedSource(options, pass);
      // On lower service tiers essential services bypass the sandbox policy.
      // Require operator confirmation AND verify the echoed network settings.
      const strict = options.secrets
        ? await options.secrets.get("DAYTONA_STRICT_NETWORK")
        : (options.env ?? process.env).DAYTONA_STRICT_NETWORK;
      if (strict !== "true") throw new Error("Daytona requires confirmed strict per-sandbox networking.");
      const seconds = Math.max(1, Math.ceil(ms / 1000));
      return runIsolated(ms, async (signal) => {
        const { Daytona, DaytonaTimeoutError } = await import("@daytonaio/sdk");
        signal.throwIfAborted();
        const client = new Daytona({
          apiKey, apiUrl: "https://app.daytona.io/api", requestTimeoutMs: ms, otelEnabled: false,
        });
        try {
          const sandbox = await client.create({
            language: "javascript",
            public: false,
            ephemeral: true,
            autoStopInterval: 1,
            ...(hosts.length ? { domainAllowList: hosts.join(",") } : { networkBlockAll: true }),
          }, { timeout: seconds });
          return {
            async execute() {
              const matches = hosts.length
                ? sandbox.domainAllowList === hosts.join(",") && !sandbox.networkBlockAll
                : sandbox.networkBlockAll === true && !sandbox.domainAllowList;
              if (!matches || sandbox.networkAllowList) throw new Error("Sandbox firewall mismatch.");
              await sandbox.fs.uploadFile(Buffer.from(code, "utf8"), SCRIPT_PATH, seconds);
              signal.throwIfAborted();
              const result = await sandbox.process.executeCommand(SCRIPT_COMMAND, undefined, undefined, seconds);
              return result.exitCode;
            },
            async stop() {
              try {
                await sandbox.stop(5, true);
              } finally {
                await client[Symbol.asyncDispose]();
              }
            },
          };
        } catch (error) {
          // A timeout may carry an already allocated, still-starting instance.
          try {
            if (error instanceof DaytonaTimeoutError && error.sandboxId) {
              await (await client.get(error.sandboxId)).stop(5, true);
            }
          } finally {
            await client[Symbol.asyncDispose]();
          }
          throw error;
        }
      });
    },
  };
}

export function createDaytonaSandboxProvider(options: HostedOptions = {}): HostedProvider {
  return hostedProvider("daytona", (codeFor, defaults) =>
    createDaytonaServerSandbox({ ...options, codeFor }, defaults), options.codeFor);
}

export const sandboxDaytonaPlugin = definePlugin({
  name: "@ever-zero/plugin-sandbox-daytona",
  provides: [
    { ref: SandboxProviderRef, impl: () => createDaytonaSandboxProvider() },
    { ref: ServerSandboxDaytonaRef, impl: () => createDaytonaServerSandbox() },
  ],
});

export default sandboxDaytonaPlugin;
