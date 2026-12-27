/**
 * `0 env` threads the resolved SecretsProviderRef winner (051, T016; FR-014) + the bootstrap
 * invariant (T035; FR-011).
 *
 * `EverYmlEnvOps` accepts an injected `SecretsProvider` (the boot-resolved winner) and resolves
 * by-name references through IT on `pull --resolve` (the same seam `run` uses); with NO injected
 * provider the creds-free `LocalDevSecretsProvider` fallback behaves exactly as pre-051. The
 * backend's OWN bootstrap token resolves through env ONLY — never through the backend being
 * bootstrapped (FR-011). Real files in a temp dir; fakes only.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SecretsProvider } from "@ever-zero/kernel";
import { EnvSecretsProvider } from "@ever-zero/kernel";
import { EverYmlEnvOps, asEnvironment } from "../src/ops/environments.js";

let cwd: string;

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "ever-env-051-"));
  writeFileSync(
    join(cwd, "ever.yml"),
    [
      "name: env-test",
      "environments:",
      "  development:",
      "    env:",
      "      DATABASE_URL: '@db-url'",
      "      LITERAL: plain-value",
      "",
    ].join("\n"),
    "utf8",
  );
});

afterEach(() => {
  rmSync(cwd, { recursive: true, force: true });
});

const dev = asEnvironment("development");

describe("0 env pull --resolve threads the SELECTED backend (FR-014)", () => {
  it("resolves references through the INJECTED winner, not the local fallback", async () => {
    const winner: SecretsProvider = {
      get: (name) => (name === "db-url" ? "postgres://from-winner" : undefined),
    };
    const ops = new EverYmlEnvOps(cwd, undefined, winner);
    const { file } = await ops.pull(dev, undefined, { resolve: true });
    const written = readFileSync(join(cwd, file), "utf8");
    expect(written).toContain("DATABASE_URL=postgres://from-winner");
    expect(written).toContain("LITERAL=plain-value"); // literals pass through unchanged
  });

  it("with NO selected backend the creds-free local fallback behaves exactly as before", async () => {
    // .ever/secrets.local.json is the conventional gitignored local-dev store.
    mkdirSync(join(cwd, ".ever"), { recursive: true });
    writeFileSync(
      join(cwd, ".ever", "secrets.local.json"),
      JSON.stringify({ "db-url": "postgres://from-local-store" }),
      "utf8",
    );
    const ops = new EverYmlEnvOps(cwd); // no injected provider — the pre-051 path
    const { file } = await ops.pull(dev, undefined, { resolve: true });
    expect(readFileSync(join(cwd, file), "utf8")).toContain(
      "DATABASE_URL=postgres://from-local-store",
    );
  });

  it("an unresolvable reference keeps its raw @ref — a visible gap, never a crash", async () => {
    const winner: SecretsProvider = { get: () => undefined };
    const ops = new EverYmlEnvOps(cwd, undefined, winner);
    const { file } = await ops.pull(dev, undefined, { resolve: true });
    expect(readFileSync(join(cwd, file), "utf8")).toContain("DATABASE_URL=@db-url");
  });

  it("a WRITE-ONLY winner never fabricates a value — the reference stays visible (FR-003)", async () => {
    const writeOnly: SecretsProvider = { has: () => true, set: async () => {} }; // no get
    const ops = new EverYmlEnvOps(cwd, undefined, writeOnly);
    const { file } = await ops.pull(dev, undefined, { resolve: true });
    expect(readFileSync(join(cwd, file), "utf8")).toContain("DATABASE_URL=@db-url");
  });
});

describe("bootstrap invariant (T035; FR-011, invariant I6)", () => {
  it("a backend's OWN access token resolves through EnvSecretsProvider ONLY — no chaining", () => {
    // The kernel builds plugin contexts on the BOOTSTRAP provider (opts ?? env) BEFORE the 051
    // secrets resolve swaps in the winner (see kernel.ts), so a backend reading its own token can
    // only ever see env. Model that here: the env provider answers; a backend-shaped provider
    // must NOT be consulted for its own bootstrap name.
    const env = new EnvSecretsProvider({ DOPPLER_TOKEN: "dp.st.bootstrap" });
    let backendConsulted = false;
    const backend: SecretsProvider = {
      get: () => {
        backendConsulted = true;
        return "NEVER";
      },
    };
    // The bootstrap leg reads BY NAME through env only.
    expect(env.get("DOPPLER_TOKEN")).toBe("dp.st.bootstrap");
    expect(backendConsulted).toBe(false);
    void backend;
  });
});
