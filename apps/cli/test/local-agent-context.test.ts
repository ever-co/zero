import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeContext } from "../src/kernel-bridge.js";
import { makeEverRepo, makeTmpDir, rmTmpDir } from "./fakes.js";

const local = "@ever-zero/provider-ai-local";
const baseURL = "http://127.0.0.1:8123/v1";
const secretRef = "LOCAL_AI_API_KEY";
const selected = {
  provider: "provider-ai-local",
  model: { vendor: "local", name: "model.one" },
  local: { baseURL, modelIdFormat: "name" },
};

let cwd: string;

// The real kernel discovers these two competing registrations. The stub reports
// only its inputs and whether a handle resolved, never a secret or environment.
async function install(name: string, secrets: string[] = []) {
  const dir = join(cwd, "node_modules", name);
  await mkdir(dir, { recursive: true });
  const ever = {
    name, provides: ["@ever-zero/core:agent-provider"],
    needs: { net: ["127.0.0.1", "localhost"], secrets },
  };
  await writeFile(join(dir, "package.json"), JSON.stringify({ name, version: "1.0.0", main: "index.mjs", ever }));
  await writeFile(join(dir, "index.mjs"), `
    export default {
      name: ${JSON.stringify(name)},
      provides: [{
        ref: { id: "@ever-zero/core:agent-provider" },
        impl: (ctx) => ({
          generate: async () => ({
            plugin: ctx.plugin, agent: ctx.agent, mode: ctx.mode,
            hasHandle: !!ctx.secret, resolved: !!(await ctx.secret?.resolve())
          }),
        }),
      }],
    };
  `);
}

async function boot(agent: unknown, grants: string[] = [], competing = false) {
  await makeEverRepo(cwd, JSON.stringify({ plugins: [local], agent, other: "unrelated" }));
  await install(local, grants);
  if (competing) await install("@ever-zero/provider-ai-sdk");
  return makeContext({ cwd });
}

beforeEach(async () => {
  cwd = await makeTmpDir("local-context-");
  vi.stubEnv("EVER_AGENT_OFFLINE", "");
  vi.stubEnv("EVER_LOCAL_AI_BASE_URL", "");
  vi.stubEnv(secretRef, "fixture-only");
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rmTmpDir(cwd);
});

describe("local agent selection at CLI boot", () => {
  it.each([false, true])("applies the model on the first boot with competing provider %s", async (both) => {
    const ctx = await boot(selected, [secretRef], both);
    expect(ctx.resolved).not.toBeNull();
    expect(ctx.agentOffline).toBe(false);
    expect(await ctx.agent!.generate("test")).toEqual({
      plugin: local, agent: selected, mode: "online", hasHandle: false, resolved: false,
    });
  });

  it("uses the full package name and the server selected outside the repo", async () => {
    vi.stubEnv("EVER_LOCAL_AI_BASE_URL", baseURL);
    const ctx = await boot({ provider: local, model: selected.model });
    expect(await ctx.agent!.generate("test")).toMatchObject({
      plugin: local, agent: { model: selected.model, local: { baseURL } }, mode: "online",
    });
  });

  it("resolves only the declared secret for a matching operator-selected server", async () => {
    vi.stubEnv("EVER_LOCAL_AI_BASE_URL", baseURL);
    const ctx = await boot({ ...selected, secretRef }, [secretRef]);
    expect(await ctx.agent!.generate("test")).toMatchObject({ hasHandle: true, resolved: true });
  });

  it("uses the effective profile without changing the project's next boot", async () => {
    await boot(selected);
    const profiles = join(cwd, ".ever", "profiles");
    await mkdir(profiles, { recursive: true });
    await writeFile(join(profiles, "alternate.yml"), "agent:\n  model:\n    name: model.two\n");
    const alternate = await makeContext({ cwd, profile: "alternate" });
    const normal = await makeContext({ cwd });
    expect(await alternate.agent!.generate("test")).toMatchObject({
      agent: { model: { name: "model.two", vendor: "local" } },
    });
    expect(await normal.agent!.generate("test")).toMatchObject({ agent: selected });
  });

  it("keeps the normal kernel context when a different provider is configured", async () => {
    const ctx = await boot({ ...selected, provider: "another" });
    expect(await ctx.agent!.generate("test")).toEqual({
      plugin: local, agent: undefined, mode: undefined, hasHandle: false, resolved: false,
    });
  });

  it.each(["1", " true ", "yes", "ON"])("honors forced offline mode %s", async (value) => {
    vi.stubEnv("EVER_AGENT_OFFLINE", value);
    const ctx = await boot(selected);
    expect(ctx.agentOffline).toBe(true);
    expect(ctx.resolved).not.toBeNull();
  });

  it.each(["https://example.invalid/v1", "http://user@localhost/v1", "file:///data", "http://localhost/v1?q=1"])(
    "stays offline for an unsuitable endpoint %s", async (url) => {
      const ctx = await boot({ ...selected, local: { baseURL: url } });
      expect(ctx.agentOffline).toBe(true);
    },
  );

  it("stays offline when only a model is configured", async () => {
    expect((await boot({ ...selected, local: {} })).agentOffline).toBe(true);
  });

  it("keeps a disabled local provider offline even with a configured URL", async () => {
    expect((await boot({ ...selected, local: { baseURL, enabled: false } })).agentOffline).toBe(true);
  });

  it("never lets project configuration redirect the named credential", async () => {
    vi.stubEnv("EVER_LOCAL_AI_BASE_URL", "http://127.0.0.1:8124/v1");
    expect((await boot({ ...selected, secretRef }, [secretRef])).agentOffline).toBe(true);
  });

  it("requires the plugin grant for authenticated requests", async () => {
    vi.stubEnv("EVER_LOCAL_AI_BASE_URL", baseURL);
    expect((await boot({ ...selected, secretRef })).agentOffline).toBe(true);
  });

  it("fails before a protected call if the named secret is missing", async () => {
    vi.stubEnv("EVER_LOCAL_AI_BASE_URL", baseURL);
    vi.stubEnv(secretRef, "");
    const ctx = await boot({ ...selected, secretRef }, [secretRef]);
    await expect(ctx.agent!.generate("test")).rejects.toThrow("local model credential is unavailable");
  });

  it("declines an unpinned key even when the plugin declares the name", async () => {
    expect((await boot({ ...selected, secretRef }, [secretRef])).agentOffline).toBe(true);
  });

  it("does not accept an unrelated secret, even if a manifest lists it", async () => {
    vi.stubEnv("EVER_LOCAL_AI_BASE_URL", baseURL);
    expect((await boot({ ...selected, secretRef: "OTHER" }, ["OTHER"])).agentOffline).toBe(true);
  });
});
