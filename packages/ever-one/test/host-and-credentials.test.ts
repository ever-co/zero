/**
 * Host config + the stored login (Ever One parity R108, spec 009 §5): the https-except-loopback
 * rule, the host precedence, the by-name token ref, the owner-only file store and the session
 * precedence (`EVER_ONE_TOKEN` → the stored login FOR THAT HOST → none).
 */

import { chmod, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  CREDENTIALS_FILE,
  CredentialsFileError,
  DEFAULT_EVER_ONE_HOST,
  InsecureHostError,
  InvalidHostError,
  configDir,
  fileCredentialStore,
  hostOrigin,
  memoryCredentialStore,
  resolveHost,
  resolveSession,
  tokenRefFor,
} from "../src/index.js";
import type { StoredLogin } from "../src/index.js";

const login = (token: string): StoredLogin => ({
  token,
  tokenType: "Bearer",
  scopes: ["project:read", "project:deploy"],
  savedAt: "2026-10-22T10:00:00.000Z",
});

describe("hostOrigin — https always, http only for loopback", () => {
  it("normalises a bare host to an https origin", () => {
    expect(hostOrigin("one-app.ever.co")).toBe("https://one-app.ever.co");
    expect(hostOrigin(" https://one.example.com/ ")).toBe("https://one.example.com");
    expect(hostOrigin("one.example.com:8443")).toBe("https://one.example.com:8443");
  });

  it("gives a bare loopback host plain http, and keeps an explicit loopback scheme", () => {
    expect(hostOrigin("127.0.0.1:8080")).toBe("http://127.0.0.1:8080");
    expect(hostOrigin("localhost:3000")).toBe("http://localhost:3000");
    expect(hostOrigin("http://[::1]:3000")).toBe("http://[::1]:3000");
    expect(hostOrigin("https://127.0.0.1:8443")).toBe("https://127.0.0.1:8443");
  });

  it("refuses plain http for a non-loopback host (a key never travels in clear text)", () => {
    expect(() => hostOrigin("http://one-app.ever.co")).toThrow(InsecureHostError);
    // `*.localhost` goes through the system resolver, so it is not trusted as loopback.
    expect(() => hostOrigin("http://api.localhost:3000")).toThrow(InsecureHostError);
    expect(hostOrigin("api.localhost:3000")).toBe("https://api.localhost:3000");
  });

  it("refuses values that are not a bare origin", () => {
    for (const bad of ["", "   ", "ftp://x.y", "https://one-app.ever.co/v1", "https://u:p@one.ever.co", "https://a.b?x=1"]) {
      expect(() => hostOrigin(bad), bad).toThrow(InvalidHostError);
    }
  });
});

describe("resolveHost precedence", () => {
  it("explicit → EVER_ONE_HOST → stored default → one-app.ever.co", () => {
    const env = { EVER_ONE_HOST: "env.example.com" };
    expect(resolveHost({ explicit: "flag.example.com", env, storedDefault: "https://stored.example.com" })).toBe(
      "https://flag.example.com",
    );
    expect(resolveHost({ env, storedDefault: "https://stored.example.com" })).toBe("https://env.example.com");
    expect(resolveHost({ env: {}, storedDefault: "https://stored.example.com" })).toBe("https://stored.example.com");
    expect(resolveHost({ env: { EVER_ONE_HOST: "  " } })).toBe(`https://${DEFAULT_EVER_ONE_HOST}`);
  });
});

describe("tokenRefFor — the by-name reference, byte-compatible with the earlier device-login naming", () => {
  it("drops the scheme and dashes other characters", () => {
    expect(tokenRefFor("https://one-app.ever.co")).toBe("@ever-login-one-app.ever.co");
    expect(tokenRefFor("one-app.ever.co")).toBe("@ever-login-one-app.ever.co");
    expect(tokenRefFor("http://127.0.0.1:8080")).toBe("@ever-login-127.0.0.1-8080");
  });
});

describe("fileCredentialStore", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ever-one-creds-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("saves per host, makes the last login the default, and reads it back", async () => {
    const store = fileCredentialStore({ dir });
    expect(await store.get("https://one-app.ever.co")).toBeUndefined();
    await store.set("https://one-app.ever.co", login("one_a_x"));
    await store.set("https://one.example.com", login("one_b_y"));
    expect((await store.get("https://one-app.ever.co"))?.token).toBe("one_a_x");
    expect(await store.defaultHost()).toBe("https://one.example.com");
    expect([...(await store.hosts())].sort()).toEqual(["https://one-app.ever.co", "https://one.example.com"]);
  });

  it("writes the file owner-only on POSIX", async () => {
    const store = fileCredentialStore({ dir });
    await store.set("https://one-app.ever.co", login("one_a_x"));
    const st = await stat(join(dir, CREDENTIALS_FILE));
    if (process.platform !== "win32") expect(st.mode & 0o077).toBe(0);
    expect(JSON.parse(await readFile(join(dir, CREDENTIALS_FILE), "utf8")).version).toBe(1);
  });

  it("delete forgets one host, CLEARS the default when it was the default, and removes the file when empty", async () => {
    const store = fileCredentialStore({ dir });
    await store.set("https://a.example.com", login("one_a_x"));
    await store.set("https://b.example.com", login("one_b_y"));
    expect(await store.delete("https://b.example.com")).toBe(true);
    expect(await store.defaultHost()).toBeUndefined(); // never silently re-targets another host
    expect(await store.delete("https://b.example.com")).toBe(false);
    expect(await store.delete("https://a.example.com")).toBe(true);
    await expect(stat(join(dir, CREDENTIALS_FILE))).rejects.toThrow();
  });

  it("reads a corrupt file as empty, but REFUSES to overwrite it (other hosts' logins are not lost)", async () => {
    await writeFile(join(dir, CREDENTIALS_FILE), "{not json", "utf8");
    const store = fileCredentialStore({ dir });
    expect(await store.hosts()).toEqual([]);
    await expect(store.set("https://one-app.ever.co", login("one_a_x"))).rejects.toBeInstanceOf(CredentialsFileError);
    expect(await readFile(join(dir, CREDENTIALS_FILE), "utf8")).toBe("{not json");
  });

  it("assertWritable: a missing file passes; a corrupt one throws; a read-only file throws; no probe is left", async () => {
    const store = fileCredentialStore({ dir });
    await expect(store.assertWritable!()).resolves.toBeUndefined();
    await writeFile(join(dir, "credentials.json"), "{not json", "utf8");
    await expect(store.assertWritable!()).rejects.toThrow(/credentials/i);
    await writeFile(join(dir, "credentials.json"), JSON.stringify({ version: 1, hosts: {} }), "utf8");
    await chmod(join(dir, "credentials.json"), 0o444);
    try {
      // root ignores file modes, so the read-only case only holds for a normal user
      if (process.getuid?.() !== 0) {
        await expect(store.assertWritable!()).rejects.toMatchObject({ code: expect.stringMatching(/EACCES|EPERM/) });
      }
    } finally {
      await chmod(join(dir, "credentials.json"), 0o600);
    }
    expect((await readdir(dir)).filter((f) => f.startsWith(".write-probe"))).toEqual([]);
  });

  it("leaves no temp copy of the key behind", async () => {
    const store = fileCredentialStore({ dir });
    await store.set("https://one-app.ever.co", login("one_a_x"));
    const { readdir } = await import("node:fs/promises");
    expect((await readdir(dir)).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("configDir honours EVER_CONFIG_DIR", () => {
    expect(configDir({ EVER_CONFIG_DIR: dir })).toBe(dir);
    expect(configDir({})).toMatch(/\.ever$/);
  });
});

describe("resolveSession", () => {
  it("EVER_ONE_TOKEN is used only for ITS host (EVER_ONE_HOST, else one-app.ever.co)", async () => {
    const store = memoryCredentialStore();
    // an explicit --host elsewhere never receives the CI key
    expect(await resolveSession({ env: { EVER_ONE_TOKEN: "one_env_k" }, store, host: "staging.example.com" })).toBeNull();
    // a stored default elsewhere never receives it either
    await store.set("https://staging.example.com", login("one_staging_k"));
    const s = await resolveSession({ env: { EVER_ONE_TOKEN: "one_env_k" }, store });
    expect(s).toMatchObject({ host: "https://staging.example.com", token: "one_staging_k", source: "store" });
    // EVER_ONE_HOST names the CI key's host
    expect(
      await resolveSession({ env: { EVER_ONE_TOKEN: "one_env_k", EVER_ONE_HOST: "staging.example.com" }, store }),
    ).toMatchObject({ host: "https://staging.example.com", token: "one_env_k", source: "env" });
  });

  it("prefers EVER_ONE_TOKEN, then the stored login for the resolved host", async () => {
    const store = memoryCredentialStore({ "https://one-app.ever.co": login("one_store_k") });
    expect(await resolveSession({ env: { EVER_ONE_TOKEN: "one_env_k" }, store })).toEqual({
      host: "https://one-app.ever.co",
      token: "one_env_k",
      source: "env",
    });
    const fromStore = await resolveSession({ env: {}, store });
    expect(fromStore?.token).toBe("one_store_k");
    expect(fromStore?.source).toBe("store");
  });

  it("never sends a key to a host it was not minted by", async () => {
    const store = memoryCredentialStore({ "https://one-app.ever.co": login("one_store_k") });
    expect(await resolveSession({ env: {}, store, host: "one.example.com" })).toBeNull();
  });

  it("is null with no key anywhere", async () => {
    expect(await resolveSession({ env: {}, store: memoryCredentialStore() })).toBeNull();
  });
});
