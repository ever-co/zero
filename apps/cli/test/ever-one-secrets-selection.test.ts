/**
 * Ever One parity R104 — how `secrets.provider: ever-one` reaches the kernel and `0 env`:
 *   - always selected BY PACKAGE NAME (`provider-secrets-ever-one`) — so no other installed store can
 *     win in its place (051 FR-018);
 *   - the CLI's BUNDLED plugin is always offered, with its real manifest (`needs` included); the boot
 *     adds it only when discovery found no copy in the project, so an installed copy wins;
 *   - an Ever One selection that did not bind is reported, never resolved from the local store;
 *   - any other value passes through unchanged (`ever` stays the local sealed store);
 *   - `0 env` resolves each reference WITH its environment scope, so a per-environment backend reads
 *     the right environment's value.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import type { ResolvedRuntime } from "@ever-zero/kernel";
import { everOneSecretsChoice, makeContext, selectedSecretsProviderFor, unboundSecretsBackend } from "../src/kernel-bridge.js";
import type { EverYml } from "../src/ever-yml.js";
import { EverYmlEnvOps } from "../src/ops/environments.js";
import { resolveRefValues } from "../src/ops/secrets-provider.js";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "./fakes.js";

let dir: string;
beforeEach(async () => {
  dir = await makeTmpDir();
  await makeEverRepo(dir, "link:\n  project: acme\n  target: ever\nsecrets:\n  provider: ever-one\n");
});
afterEach(async () => {
  await rmTmpDir(dir);
});

describe("everOneSecretsChoice", () => {
  it("selected by package name + the bundled plugin, with its real manifest, for the boot list", async () => {
    const choice = await everOneSecretsChoice(dir, "ever-one");
    expect(choice.selection).toBe("provider-secrets-ever-one");
    expect(choice.loadError).toBeUndefined();
    expect(choice.bundled?.name).toBe("@ever-zero/provider-secrets-ever-one");
    expect(choice.bundled?.manifest).toEqual({
      name: "@ever-zero/provider-secrets-ever-one",
      provides: ["ever.secrets"],
      needs: { secrets: ["EVER_ONE_TOKEN"], net: ["one-app.ever.co"] },
    });
    const plugin = await choice.bundled!.load();
    expect(plugin.provides?.map((p) => p.ref.id)).toEqual(["ever.secrets"]);
  }, 60_000);

  it("other values pass through unchanged (`ever` stays the local sealed store)", async () => {
    expect(await everOneSecretsChoice(dir, "ever")).toEqual({ selection: "ever" });
    expect(await everOneSecretsChoice(dir, "doppler")).toEqual({ selection: "doppler" });
    expect(await everOneSecretsChoice(dir, undefined)).toEqual({ selection: undefined });
  });
});

describe("selectedSecretsProviderFor", () => {
  const resolvedWith = (secrets: unknown) => ({ resolved: { secrets } as unknown as ResolvedRuntime });
  const provider = { get: async () => "v" };

  it("threads a plugin winner (the bundled Ever One plugin is one), never the env default", () => {
    expect(selectedSecretsProviderFor(resolvedWith({ provider, source: "plugin" }))).toBe(provider);
    expect(selectedSecretsProviderFor(resolvedWith({ provider, source: "env-default" }))).toBeUndefined();
  });
});

describe("unboundSecretsBackend — no silent local fallback", () => {
  const config = { secrets: { provider: "ever-one" } } as unknown as EverYml;

  it("reports an Ever One selection that did not bind (boot failed ⇒ resolved null)", async () => {
    const why = await unboundSecretsBackend({ cwd: dir, config, resolved: null });
    expect(why?.backend).toBe("ever-one");
    expect(why?.reason).toMatch(/did not bind|could not load/);
  }, 60_000);

  it("reports ANY selected backend that did not bind (e.g. doppler, or a case variant)", async () => {
    const doppler = { secrets: { provider: "doppler" } } as unknown as EverYml;
    expect(await unboundSecretsBackend({ cwd: dir, config: doppler, resolved: null })).toMatchObject({ backend: "doppler" });
    const upper = { secrets: { provider: "Ever-One" } } as unknown as EverYml;
    expect(await unboundSecretsBackend({ cwd: dir, config: upper, resolved: null })).toMatchObject({ backend: "ever-one" });
  }, 60_000);

  it("is quiet when the backend bound, or when no backend is selected", async () => {
    const bound = { secrets: { provider: { get: async () => "v" }, source: "plugin" } } as unknown as ResolvedRuntime;
    expect(await unboundSecretsBackend({ cwd: dir, config, resolved: bound })).toBeUndefined();
    expect(await unboundSecretsBackend({ cwd: dir, config: {} as EverYml, resolved: null })).toBeUndefined();
  });
});

describe("a real boot binds the bundled Ever One backend (its hand-built manifest passes the kernel)", () => {
  it("`secrets.provider: ever-one` with no project copy ⇒ the plugin backend is selected", async () => {
    await fs.writeFile(path.join(dir, "ever.yml"), "link:\n  project: acme\n  target: ever\nsecrets:\n  provider: ever-one\n", "utf8");
    const ctx = await makeContext({ cwd: dir });
    expect(ctx.resolved).not.toBeNull();
    expect(ctx.resolved!.secrets).toMatchObject({ source: "plugin", selected: "provider-secrets-ever-one" });
    expect(selectedSecretsProviderFor(ctx)).toBeDefined();
    expect(await unboundSecretsBackend(ctx)).toBeUndefined();
  }, 120_000);
});

describe("0 pull --resolve — a selected backend that did not bind", () => {
  it("is refused up front (typed, not 'not an Ever Zero repo'), and ever.yml is left untouched", async () => {
    const Pull = (await import("../src/commands/pull.js")).default as unknown as new (a: unknown[], b: unknown) => Record<string, unknown>;
    const before = await fs.readFile(path.join(dir, "ever.yml"), "utf8");
    const inst = new Pull([], {});
    inst.parse = async () => ({ args: {}, flags: { json: true, resolve: true } });
    const res = (await (inst.oneShot as (c: unknown) => Promise<unknown>).call(inst, {
      cwd: dir,
      isEverRepo: true,
      resolved: null,
      config: { secrets: { provider: "ever-one" } },
    })) as { ok: boolean; output: Record<string, unknown> };
    expect(res.ok).toBe(false);
    expect(res.output).toMatchObject({ error: "secrets-backend-unavailable", backend: "ever-one" });
    expect(await fs.readFile(path.join(dir, "ever.yml"), "utf8")).toBe(before);
  }, 60_000);
});

describe("0 env — an Ever One selection that did not bind", () => {
  it("refuses `pull --resolve` and `run` instead of resolving from the local store", async () => {
    const Env = (await import("../src/commands/env.js")).default as unknown as new (a: unknown[], b: unknown) => Record<string, unknown>;
    const config = { secrets: { provider: "ever-one" } } as unknown as EverYml;
    for (const [action, flags] of [["pull", { env: "development", resolve: true }], ["run", { env: "development" }]] as const) {
      const inst = new Env([], {});
      inst.parse = async () => ({ args: { action }, flags: { json: true, ...flags }, argv: [action, "node", "-v"] });
      const res = (await (inst.oneShot as (c: unknown) => Promise<{ ok: boolean; output: unknown }>).call(inst, {
        cwd: dir,
        isEverRepo: true,
        resolved: null,
        config,
      })) as { ok: boolean; output: Record<string, unknown> };
      expect(res.ok).toBe(false);
      expect(res.output).toMatchObject({ error: "secrets-backend-unavailable", backend: "ever-one" });
    }
    await expect(fs.access(path.join(dir, ".env.development"))).rejects.toThrow();
  }, 60_000);
});

describe("references resolve WITH their environment scope", () => {
  it("resolveRefValues passes the scope to the backend", async () => {
    const scopes: unknown[] = [];
    const backend = {
      get: async (name: string, scope?: unknown) => {
        scopes.push(scope);
        return `${name}-value`;
      },
    };
    expect(await resolveRefValues({ A: "secret:API_KEY", B: "literal" }, backend, { environment: "preview" })).toEqual({
      A: "API_KEY-value",
      B: "literal",
    });
    expect(scopes).toEqual([{ environment: "preview" }]);
  });

  it("0 env pull --resolve resolves through the selected backend for that environment", async () => {
    await fs.writeFile(
      path.join(dir, "ever.yml"),
      "link:\n  project: acme\n  target: ever\nenvironments:\n  preview:\n    env:\n      API_KEY: secret:API_KEY\n",
      "utf8",
    );
    const scopes: unknown[] = [];
    const backend = {
      get: async (name: string, scope?: unknown) => {
        scopes.push(scope);
        return `${name}-from-ever-one`;
      },
    };
    const ops = new EverYmlEnvOps(dir, undefined, backend);
    const { file } = await ops.pull("preview", undefined, { resolve: true });
    expect(await fs.readFile(path.join(dir, file), "utf8")).toContain("API_KEY=API_KEY-from-ever-one");
    expect(scopes).toEqual([{ environment: "preview" }]);
  });
});
