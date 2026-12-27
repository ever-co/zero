/**
 * `0 env <ls|add|update|rm|pull|run>` scopes vars across the three environments with per-branch
 * overrides; pull writes a local env file; run injects without writing; secrets stay BY NAME; the
 * resolved model scopes per environment (T009, FR-006/-007, NFR-006).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { EverYmlEnvOps, resolveEnvVars, resolveModelFor } from "../../src/ops/environments.js";
import { readEverYml } from "../../src/ever-yml.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";

const YML = [
  "agent: ever-provider-hosted",
  "environments:",
  "  production:",
  "    model: ever-provider-hosted",
  "    env:",
  "      DATABASE_URL: '@db-url'",
  "  preview:",
  "    model: ever-provider-local",
  "  branches:",
  "    'feat/*':",
  "      env:",
  "        FLAG_X: '@flag-x'",
  "",
].join("\n");

describe("env scoping (FR-006/-007, NFR-006)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await fs.writeFile(path.join(dir, "ever.yml"), YML, "utf8");
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("ls scopes vars per environment with per-branch overrides (secrets by NAME)", async () => {
    const ops = new EverYmlEnvOps(dir);
    const prod = await ops.ls("production");
    expect(prod["DATABASE_URL"]).toBe("@db-url"); // a reference, never a literal value.
    const featBranch = await ops.ls("production", "feat/new-thing");
    expect(featBranch["FLAG_X"]).toBe("@flag-x");
  });

  it("per-environment model resolves declaratively: preview→local, prod→hosted (FR-007)", async () => {
    const doc = await readEverYml(dir);
    expect(resolveModelFor(doc, "preview")).toBe("ever-provider-local");
    expect(resolveModelFor(doc, "production")).toBe("ever-provider-hosted");
  });

  it("add records a reference by NAME; rejects an inlined secret value (NFR-006)", async () => {
    const ops = new EverYmlEnvOps(dir);
    await ops.withRef("@api-key").add("preview", "API_KEY");
    const after = await ops.ls("preview");
    expect(after["API_KEY"]).toBe("@api-key");

    const longLiteral = "sk-" + "x".repeat(60);
    await expect(ops.withRef(longLiteral).add("preview", "LEAK")).rejects.toThrow(/secret/i);
  });

  it("env pull WRITES a local env file; env run injects WITHOUT writing to disk", async () => {
    const ops = new EverYmlEnvOps(dir);
    const out = await ops.pull("production", ".env.test");
    expect(out.file).toBe(".env.test");
    const written = await fs.readFile(path.join(dir, ".env.test"), "utf8");
    expect(written).toContain("DATABASE_URL=@db-url");

    const filesBefore = (await fs.readdir(dir)).sort();
    // process.execPath (the running node binary) is the only command guaranteed to exist
    // cross-platform; `echo` is a shell built-in on Windows and spawn() uses shell:false.
    const res = await ops.run("production", [process.execPath, "-e", "process.exit(0)"]);
    expect(res.exitCode).toBe(0);
    const filesAfter = (await fs.readdir(dir)).sort();
    expect(filesAfter).toEqual(filesBefore); // run wrote nothing to disk.
  });

  it("rm removes a scoped reference", async () => {
    const ops = new EverYmlEnvOps(dir);
    await ops.rm("production", "DATABASE_URL");
    const after = await ops.ls("production");
    expect(after["DATABASE_URL"]).toBeUndefined();
  });

  it("resolveEnvVars layers env scope over the top-level env map", () => {
    const doc = { env: { GLOBAL: "@g" }, environments: { production: { env: { LOCAL: "@l" } } } };
    const vars = resolveEnvVars(doc, "production");
    expect(vars).toEqual({ GLOBAL: "@g", LOCAL: "@l" });
  });
});
