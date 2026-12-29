/** 069 FR-006. Opt-in service project entry. Never imported by the runtime client. */
import { defineSandbox, type SandboxEnvironment, type SandboxSelector } from "eve/sandbox";
import { JustBashSandbox } from "eve/sandbox/just-bash";
import { DockerSandbox } from "eve/sandbox/docker";
import { VercelSandbox } from "eve/sandbox/vercel";

type Offline = { readonly networkPolicy: "deny-all" };
type Custom = {
  readonly backend: "microsandbox" | "custom";
  /** A trusted host implements the public provider lifecycle and enforces the declared policy. */
  readonly provision: (policy: Offline) => SandboxEnvironment<Offline>;
};
export type ServiceSandboxOptions =
  | { readonly backend: "just-bash"; readonly development: true; readonly network: "unrestricted" }
  | { readonly backend: "docker"; readonly image: string; readonly idleTimeoutMs?: number }
  | { readonly backend: "vercel"; readonly timeoutMs: number; readonly idleTimeoutMs?: number; readonly snapshotId?: string }
  | Custom;

export interface ServiceSandbox {
  readonly environment: SandboxEnvironment<Offline> | SandboxEnvironment<undefined>;
  readonly select: SandboxSelector;
}

function duration(value: number) {
  if (!Number.isSafeInteger(value) || value < 1000 || value > 3_600_000) {
    throw new TypeError("Expected a sandbox duration between one second and one hour");
  }
  return value;
}

function bind(environment: SandboxEnvironment<Offline>): ServiceSandbox {
  if (!environment?.provider || typeof environment.open !== "function") throw new TypeError("Missing sandbox binding");
  return Object.freeze({ environment, select: defineSandbox(() => environment.open({ networkPolicy: "deny-all" })) });
}

/** Export both the environment and selector in one service definition. No automatic provider selection. */
export function bindServiceSandbox(options: ServiceSandboxOptions): ServiceSandbox {
  if (!options || typeof options !== "object") throw new TypeError("Expected a sandbox profile");
  switch (options.backend) {
    case "just-bash": {
      if (options.development !== true || options.network !== "unrestricted") {
        throw new TypeError("The development environment has no network isolation");
      }
      const environment = JustBashSandbox.environment({ autoInstall: false });
      return Object.freeze({ environment, select: defineSandbox(() => environment.open()) });
    }
    case "docker": {
      if (typeof options.image !== "string" || options.image.length > 512 ||
          !/^[a-z0-9][a-z0-9._:/-]*@sha256:[a-f0-9]{64}$/.test(options.image)) {
        throw new TypeError("Expected a locally installed image pinned by digest");
      }
      return bind(DockerSandbox.environment({
        image: options.image, pullPolicy: "never", idleTimeoutMs: duration(options.idleTimeoutMs ?? 300_000),
      }));
    }
    case "vercel": {
      const { snapshotId } = options;
      if (snapshotId !== undefined && (typeof snapshotId !== "string" || !/^[a-zA-Z0-9_-]{1,256}$/.test(snapshotId))) {
        throw new TypeError("Invalid snapshot ID");
      }
      const defaults = {
        networkPolicy: "deny-all" as const, timeout: duration(options.timeoutMs),
        idleTimeoutMs: duration(options.idleTimeoutMs ?? 300_000),
      };
      return bind(snapshotId
        ? VercelSandbox.environment({ ...defaults, source: { type: "snapshot", snapshotId } })
        : VercelSandbox.environment(defaults));
    }
    case "custom":
    case "microsandbox": {
      if (typeof options.provision !== "function") throw new TypeError("Missing sandbox provider");
      const environment = options.provision(Object.freeze({ networkPolicy: "deny-all" }));
      if (options.backend === "microsandbox" && environment?.provider !== "microsandbox") {
        throw new TypeError("Unexpected sandbox provider");
      }
      return bind(environment);
    }
    default: throw new TypeError("Unsupported sandbox profile");
  }
}
