/**
 * `0 env run` now resolves the by-NAME env references THROUGH a `SecretsProvider` into their VALUES
 * before injecting them into the child (re-audit #11: env run injected raw `@ref` strings). The
 * creds-free LOCAL/dev provider decrypts references from an explicit map, a `.ever/secrets.local.json`
 * file, or `process.env`; a reference the provider cannot resolve keeps its raw `@ref` (a visible gap,
 * not a crash). The LIVE remote provider stays env-gated. These tests run the real child + read the
 * resolved value back via `process.env` inside the child.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { EverYmlEnvOps } from "../../src/ops/environments.js";
import {
  LocalDevSecretsProvider,
  resolveRefValues,
  secretNameOf,
} from "../../src/ops/secrets-provider.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";

const YML = [
  "environments:",
  "  development:",
  "    env:",
  "      DATABASE_URL: '@db-url'",
  "",
].join("\n");

describe("0 env run — resolves references to VALUES via the SecretsProvider (#11)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await fs.writeFile(path.join(dir, "ever.yml"), YML, "utf8");
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("injects the DECRYPTED value (not the raw @ref) when the provider resolves the name", async () => {
    // The local/dev provider maps the secret NAME `db-url` to a real value.
    const provider = new LocalDevSecretsProvider({ "db-url": "postgres://localhost/app" });
    const ops = new EverYmlEnvOps(dir, undefined, provider);
    // The child exits 0 only if it sees the DECRYPTED value — proving the reference was resolved.
    const res = await ops.run("development", [
      process.execPath,
      "-e",
      "process.exit(process.env.DATABASE_URL === 'postgres://localhost/app' ? 0 : 9)",
    ]);
    expect(res.exitCode).toBe(0);
  });

  it("keeps the raw @ref when the provider has NO value (a visible configuration gap)", async () => {
    const provider = new LocalDevSecretsProvider({}); // resolves nothing.
    const ops = new EverYmlEnvOps(dir, undefined, provider);
    const res = await ops.run("development", [
      process.execPath,
      "-e",
      "process.exit(process.env.DATABASE_URL === '@db-url' ? 0 : 9)",
    ]);
    expect(res.exitCode).toBe(0);
  });

  it("resolves a reference from a .ever/secrets.local.json file (creds-free local store)", async () => {
    await fs.mkdir(path.join(dir, ".ever"), { recursive: true });
    await fs.writeFile(
      path.join(dir, ".ever", "secrets.local.json"),
      JSON.stringify({ "db-url": "postgres://from-file/db" }),
      "utf8",
    );
    // No provider injected → EverYmlEnvOps loads the default local-dev provider from the file.
    const ops = new EverYmlEnvOps(dir);
    const res = await ops.run("development", [
      process.execPath,
      "-e",
      "process.exit(process.env.DATABASE_URL === 'postgres://from-file/db' ? 0 : 9)",
    ]);
    expect(res.exitCode).toBe(0);
  });

  it("writes NOTHING to disk on the run path even with resolution", async () => {
    const provider = new LocalDevSecretsProvider({ "db-url": "x" });
    const ops = new EverYmlEnvOps(dir, undefined, provider);
    const before = (await fs.readdir(dir)).sort();
    await ops.run("development", [process.execPath, "-e", "0"]);
    const after = (await fs.readdir(dir)).sort();
    expect(after).toEqual(before);
  });
});

describe("0 env pull --resolve — opt-in refs→VALUES into a runtime-only env file (#10)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await fs.writeFile(path.join(dir, "ever.yml"), YML, "utf8");
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("default pull still writes by-NAME references to .env.ever (reference-only, Principle 9)", async () => {
    const ops = new EverYmlEnvOps(dir, undefined, new LocalDevSecretsProvider({ "db-url": "secret" }));
    const out = await ops.pull("development"); // no opts → today's behavior.
    expect(out.file).toBe(".env.ever");
    const written = await fs.readFile(path.join(dir, ".env.ever"), "utf8");
    expect(written).toContain("DATABASE_URL=@db-url"); // raw reference, NOT the resolved value.
    expect(written).not.toContain("secret");
  });

  it("pull --resolve writes resolved VALUES (via the fake provider) to a gitignored .env by default", async () => {
    const provider = new LocalDevSecretsProvider({ "db-url": "postgres://localhost/app" });
    const ops = new EverYmlEnvOps(dir, undefined, provider);
    const out = await ops.pull("development", undefined, { resolve: true });
    expect(out.file).toBe(".env"); // default resolved target is the gitignored .env.
    const written = await fs.readFile(path.join(dir, ".env"), "utf8");
    expect(written).toContain("DATABASE_URL=postgres://localhost/app"); // the DECRYPTED value.
    expect(written).not.toContain("@db-url");
  });

  it("pull --resolve preserves an UNRESOLVED reference verbatim (visible gap, not a crash)", async () => {
    const provider = new LocalDevSecretsProvider({}); // resolves nothing.
    const ops = new EverYmlEnvOps(dir, undefined, provider);
    const out = await ops.pull("development", ".env.dev", { resolve: true });
    expect(out.file).toBe(".env.dev"); // honors an explicit file even when resolving.
    const written = await fs.readFile(path.join(dir, ".env.dev"), "utf8");
    expect(written).toContain("DATABASE_URL=@db-url"); // raw @ref kept when unresolved.
  });
});

describe("LocalDevSecretsProvider + resolveRefValues — the creds-free decryption seam (#11)", () => {
  it("secretNameOf strips the @ prefix; a non-@ value is not a reference", () => {
    expect(secretNameOf("@db-url")).toBe("db-url");
    expect(secretNameOf("plain-value")).toBeNull();
  });

  it("resolves an explicit map, then UPPER_SNAKE_CASE process.env, then keeps the raw ref", async () => {
    const provider = new LocalDevSecretsProvider({ "api-key": "from-map" }, { DB_URL: "from-env" });
    const out = await resolveRefValues(
      { API_KEY: "@api-key", DATABASE_URL: "@db-url", MISSING: "@nope", LITERAL: "public" },
      provider,
    );
    expect(out["API_KEY"]).toBe("from-map"); // explicit map wins.
    expect(out["DATABASE_URL"]).toBe("from-env"); // db-url → DB_URL in process.env.
    expect(out["MISSING"]).toBe("@nope"); // unresolved → raw reference kept (visible gap).
    expect(out["LITERAL"]).toBe("public"); // non-@ literal passes through unchanged.
  });

  it("has() reflects whether the provider can resolve a name", () => {
    const provider = new LocalDevSecretsProvider({ "db-url": "v" });
    expect(provider.has("db-url")).toBe(true);
    expect(provider.has("absent")).toBe(false);
  });
});
