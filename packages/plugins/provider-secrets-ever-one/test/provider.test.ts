/**
 * Ever One parity R104 — `@ever-zero/provider-secrets-ever-one` against a scripted fake Ever One (no
 * network): `list` is names-only for the scoped environment; `get` resolves a value BY NAME through the
 * settings route (`resolve=1`) for the `secret:NAME` handle `ever.yml` declares; a 403 on export, or a
 * secret no handle references, is the honest write-only state (never a value); `set`/`delete` hit
 * `/v1/secrets`; the project defaults to `link.project`; nothing is read until first use.
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { memoryCredentialStore } from "@ever-zero/ever-one";

import plugin, {
  EVER_ONE_SECRETS_MANIFEST,
  EverOneSecretNotExportableError,
  EverOneSecretsNoProjectError,
  createEverOneSecretsProvider,
} from "../src/index.js";

interface Seen {
  method: string;
  url: URL;
  body: unknown;
}

function fakeOne(opts: { exportStatus?: number; exportKind?: string; exportDetail?: string } = {}) {
  const seen: Seen[] = [];
  const fetchImpl = async (input: string, init?: RequestInit): Promise<Response> => {
    const url = new URL(input);
    seen.push({ method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (url.pathname === "/v1/secrets" && (init?.method ?? "GET") === "GET") {
      return ok({
        backend: "ever",
        source: "project",
        readable: true,
        secrets: [
          { name: "API_KEY", environment: "preview", readable: true, updated_at: "2026-10-22T10:00:00Z" },
          { name: "UNREFERENCED", environment: "preview", readable: true },
          { name: "PROD_ONLY", environment: "production", readable: true },
        ],
      });
    }
    if (url.pathname === "/v1/secrets") return new Response(null, { status: 204 });
    if (url.pathname === "/api/projects/settings") {
      const env = url.searchParams.get("env");
      if (url.searchParams.get("resolve") === "1") {
        if (opts.exportStatus !== undefined) {
          return new Response(JSON.stringify({ type: `urn:ever-one:${opts.exportKind ?? "forbidden"}`, status: opts.exportStatus, detail: opts.exportDetail ?? "your role does not include `secrets:manage`" }), {
            status: opts.exportStatus,
            headers: { "content-type": "application/problem+json" },
          });
        }
        return ok({ link: { project: "acme", target: "ever" }, env: { GATEWAY: "gw-value", DB: "secret:DB_URL", PUBLIC: "1" } });
      }
      return ok({
        link: { project: "acme", target: "ever" },
        env: { GATEWAY: "secret:API_KEY", PUBLIC: "1" },
        environments: { [env ?? "development"]: { env: { DB: "secret:DB_URL" } } },
      });
    }
    return new Response("not found", { status: 404 });
  };
  return { fetchImpl, seen };
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "secrets-ever-one-"));
  writeFileSync(join(dir, "ever.yml"), "link:\n  project: acme\n  target: ever\nsecrets:\n  provider: ever-one\n", "utf8");
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const make = (f: ReturnType<typeof fakeOne>, over: Record<string, unknown> = {}) =>
  createEverOneSecretsProvider({
    cwd: dir,
    env: { EVER_ONE_TOKEN: "one_k" },
    store: memoryCredentialStore(), // never the developer's real ~/.ever
    fetchImpl: f.fetchImpl,
    ...over,
  });

describe("list / has — names only, per environment", () => {
  it("lists the scoped environment's names + metadata, never a value", async () => {
    const f = fakeOne();
    const metas = await make(f).list({ environment: "preview" });
    expect(metas).toEqual([
      { name: "API_KEY", updatedAt: "2026-10-22T10:00:00Z", scope: { project: "acme", environment: "preview" } },
      { name: "UNREFERENCED", scope: { project: "acme", environment: "preview" } },
    ]);
    expect(JSON.stringify(metas)).not.toContain("gw-value");
    expect(f.seen[0]!.url.search).toBe("?project=acme&environment=preview");
  });

  it("defaults the environment to development and the project to link.project", async () => {
    const f = fakeOne();
    await make(f).has("API_KEY");
    expect(f.seen[0]!.url.search).toBe("?project=acme&environment=development");
  });
});

describe("get — a value by name, only where Ever One exports it", () => {
  it("resolves the env var whose reference is secret:NAME (top-level or the environment block)", async () => {
    const f = fakeOne();
    const p = make(f);
    expect(await p.get("API_KEY", { environment: "preview" })).toBe("gw-value");
    // DB_URL is referenced but Ever One has no value (the handle comes back unresolved)
    expect(await p.get("DB_URL", { environment: "preview" })).toBeUndefined();
    // the references + values were fetched once for the scope
    expect(f.seen.filter((s) => s.url.pathname === "/api/projects/settings")).toHaveLength(2);
  });

  it("a 403 on export is the write-only state with the actionable hint", async () => {
    const f = fakeOne({ exportStatus: 403 });
    const err = await make(f).get("API_KEY", { environment: "preview" }).catch((e) => e);
    expect(err).toBeInstanceOf(EverOneSecretNotExportableError);
    // the kernel's write-only marker (`isWriteOnlyBackendError` keys on this reason)
    expect(err.reason).toBe("write-only-backend");
    expect(err.message).toContain("project:secrets");
  });

  it("a write-only backend (GitHub) is the write-only state; a signed-out key stays signed-out", async () => {
    const gh = fakeOne({ exportStatus: 422, exportKind: "backend-unsupported", exportDetail: "github cannot read values" });
    const err = await make(gh).get("API_KEY", { environment: "preview" }).catch((e) => e);
    expect(err).toBeInstanceOf(EverOneSecretNotExportableError);
    expect(err.why).toBe("backend-unreadable");
    const out = fakeOne({ exportStatus: 403, exportKind: "forbidden", exportDetail: "sign in required" });
    const err2 = await make(out).get("API_KEY", { environment: "preview" }).catch((e) => e);
    expect(err2).not.toBeInstanceOf(EverOneSecretNotExportableError);
    expect(String(err2.message)).toContain("0 login");
  });

  it("the real wire shape of a write-only backend — 400 `invalid` + a backend-… detail — is the write-only state", async () => {
    for (const detail of ["backend-unsupported: github secrets are write-only", "backend-token-unavailable: no installation token"]) {
      const f = fakeOne({ exportStatus: 400, exportKind: "invalid", exportDetail: detail });
      const err = await make(f).get("API_KEY", { environment: "preview" }).catch((e) => e);
      expect(err).toBeInstanceOf(EverOneSecretNotExportableError);
      expect(err.why).toBe("backend-unreadable");
    }
    // any other 400 is a plain failure, never dressed up as write-only
    const other = fakeOne({ exportStatus: 400, exportKind: "invalid", exportDetail: "unknown environment" });
    const err = await make(other).get("API_KEY", { environment: "preview" }).catch((e) => e);
    expect(err).not.toBeInstanceOf(EverOneSecretNotExportableError);
  });

  it("asks Ever One for VALUES only when a referenced name is wanted (no needless export)", async () => {
    const f = fakeOne();
    await make(f).get("NOPE", { environment: "preview" });
    expect(f.seen.some((s) => s.url.searchParams.get("resolve") === "1")).toBe(false);
  });

  it("a secret no ever.yml handle references is not readable here; an unknown one is undefined", async () => {
    const f = fakeOne();
    const p = make(f);
    await expect(p.get("UNREFERENCED", { environment: "preview" })).rejects.toBeInstanceOf(EverOneSecretNotExportableError);
    expect(await p.get("NOPE", { environment: "preview" })).toBeUndefined();
  });
});

describe("set / delete", () => {
  it("PUT and DELETE /v1/secrets with the scope", async () => {
    const f = fakeOne();
    const p = make(f);
    await p.set("API_KEY", "v2", { environment: "production" });
    await p.delete("API_KEY", { environment: "production" });
    const put = f.seen.find((s) => s.method === "PUT")!;
    expect(put.body).toEqual({ project: "acme", environment: "production", name: "API_KEY", value: "v2" });
    const del = f.seen.find((s) => s.method === "DELETE")!;
    expect(del.url.search).toBe("?project=acme&environment=production&name=API_KEY");
  });
});

describe("resolution", () => {
  it("is lazy: constructing reads nothing; a missing login surfaces from the first call", async () => {
    const f = fakeOne();
    const p = createEverOneSecretsProvider({ cwd: dir, env: {}, store: memoryCredentialStore(), fetchImpl: f.fetchImpl });
    expect(f.seen).toHaveLength(0);
    await expect(p.list()).rejects.toThrow(/0 login/);
    // the message names the host it looked for, not a placeholder
    await expect(p.list()).rejects.toThrow(/https:\/\/one-app\.ever\.co/);
  });

  it("no link and no scope project is a typed error", async () => {
    writeFileSync(join(dir, "ever.yml"), "plugins: []\n", "utf8");
    await expect(make(fakeOne()).list()).rejects.toBeInstanceOf(EverOneSecretsNoProjectError);
  });

  it("the manifest mirror matches package.json's `ever` block (the CLI boots the bundled copy from it)", async () => {
    const { readFile } = await import("node:fs/promises");
    const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")) as {
      name: string;
      ever: { provides: string[]; needs: unknown };
    };
    expect(EVER_ONE_SECRETS_MANIFEST.name).toBe(pkg.name);
    expect([...EVER_ONE_SECRETS_MANIFEST.provides]).toEqual(pkg.ever.provides);
    expect(JSON.parse(JSON.stringify(EVER_ONE_SECRETS_MANIFEST.needs))).toEqual(pkg.ever.needs);
  });

  it("the plugin provides exactly the secrets token", () => {
    const provides = (plugin as { provides?: Array<{ ref: { id: string } }> }).provides!;
    expect(provides.map((p) => p.ref.id)).toEqual(["ever.secrets"]);
  });
});
