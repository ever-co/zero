/** 069 FR-006. Import the service SDK only from the opt-in project binding. */
import { expect, it, vi } from "vitest";
import { defineSandboxProvider } from "eve/sandbox/provider";
import { DockerSandbox } from "eve/sandbox/docker";
import { VercelSandbox } from "eve/sandbox/vercel";
import { parseEveConfig } from "../src/config.js";
import { bindServiceSandbox, type ServiceSandboxOptions } from "../src/sandbox.js";

const image = "local/tools@sha256:" + "1".repeat(64);

it("prepares explicit environments through the public SDK without provisioning", () => {
  const local = bindServiceSandbox({ backend: "just-bash", development: true, network: "unrestricted" });
  expect(local.environment.provider).toBe("just-bash");
  expect(typeof local.select).toBe("function");
  const docker = vi.spyOn(DockerSandbox, "environment");
  const managed = vi.spyOn(VercelSandbox, "environment");
  try {
    expect(bindServiceSandbox({ backend: "docker", image }).environment.provider).toBe("docker");
    expect(docker).toHaveBeenCalledWith({ image, pullPolicy: "never", idleTimeoutMs: 300000 });
    expect(bindServiceSandbox({ backend: "vercel", timeoutMs: 60000 }).environment.provider).toBe("vercel");
    expect(managed).toHaveBeenCalledWith({ networkPolicy: "deny-all", timeout: 60000, idleTimeoutMs: 300000 });
    bindServiceSandbox({ backend: "vercel", timeoutMs: 90000, idleTimeoutMs: 5000, snapshotId: "snap_demo" });
    expect(managed).toHaveBeenLastCalledWith({
      networkPolicy: "deny-all", timeout: 90000, idleTimeoutMs: 5000,
      source: { type: "snapshot", snapshotId: "snap_demo" },
    });
  } finally { docker.mockRestore(); managed.mockRestore(); }
});

it("passes the policy to an explicitly installed custom environment", () => {
  const custom = defineSandboxProvider<{}, { networkPolicy: "deny-all" }>({
    name: "local-pool",
    environment() {
      return {
        async prepare() { return null; },
        async start() { throw new Error("No running pool"); },
        async resume() { throw new Error("No running pool"); },
        async onSessionEnd() {},
      };
    },
  });
  const selected = custom.environment({});
  const provision = vi.fn(() => selected);
  const binding = bindServiceSandbox({ backend: "custom", provision });
  expect(parseEveConfig({ sandbox: "custom" }).sandbox).toBe("custom");
  expect(binding.environment).toBe(selected);
  expect(provision).toHaveBeenCalledExactlyOnceWith({ networkPolicy: "deny-all" });
  expect(() => bindServiceSandbox({ backend: "microsandbox", provision })).toThrow("Unexpected");
});

it("never silently broadens a profile or chooses a replacement", () => {
  for (const invalid of [
    {}, { backend: "host" }, { backend: "just-bash" },
    { backend: "just-bash", development: true, network: "deny-all" },
    { backend: "docker", image: "latest" }, { backend: "docker", image, idleTimeoutMs: 0 },
    { backend: "vercel", timeoutMs: Infinity }, { backend: "vercel", timeoutMs: 5000, snapshotId: "../other" },
    { backend: "microsandbox" }, { backend: "custom" },
  ]) expect(() => bindServiceSandbox(invalid as ServiceSandboxOptions)).toThrow();
});
