/** §16b.2, 057 FR-004. The same MemoryStore behavior across independent providers. */
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildMemoryTools, openMemoryProvider, scopedMemoryProvider } from "../src/index.js";
import type { MemoryProviderOptions, MemoryScope } from "../src/index.js";

const redis = vi.hoisted(() => {
  const values = new Map<string, Map<string, string>>();
  return {
    isOpen: true,
    on: vi.fn(),
    connect: vi.fn(),
    close: vi.fn(),
    hGet: vi.fn(async (scope: string, key: string) => values.get(scope)?.get(key)),
    hSet: vi.fn(async (scope: string, key: string, value: string) => {
      if (!values.has(scope)) values.set(scope, new Map());
      values.get(scope)!.set(key, value);
    }),
    hDel: vi.fn(async (scope: string, key: string) => values.get(scope)?.delete(key)),
    hKeys: vi.fn(async (scope: string) => [...(values.get(scope)?.keys() ?? [])]),
    values,
  };
});

const blob = vi.hoisted(() => {
  const values = new Map<string, string>();
  return {
    get: vi.fn(async (path: string) => {
      const value = values.get(path);
      return value === undefined ? null : { stream: new Response(value).body };
    }),
    put: vi.fn(async (path: string, value: string) => values.set(path, value)),
    del: vi.fn(async (path: string) => values.delete(path)),
    list: vi.fn(async ({ cursor }: { cursor?: string }) => {
      // Return one entry per page, including foreign paths the adapter must discard.
      const offset = Number(cursor ?? 0);
      const blobs = [...values.keys()].slice(offset, offset + 1).map(pathname => ({ pathname }));
      return { blobs, hasMore: offset + 1 < values.size, cursor: String(offset + 1) };
    }),
    values,
  };
});
vi.mock("redis", () => ({ createClient: () => redis }));
vi.mock("@vercel/blob", () => blob);

const scope = { application: "site", tenant: "org", principal: "reader" };
const secret = { name: "TEST_STORAGE", resolve: async () => "fixture" };
const providers: MemoryProviderOptions[] = [
  { driver: "sqlite", filename: ":memory:" },
  { driver: "redis", url: secret },
  { driver: "blob", token: secret },
];

beforeEach(() => {
  vi.clearAllMocks();
  redis.values.clear();
  blob.values.clear();
});

describe.each(providers)("$driver scoped memory", options => {
  it("isolates each dimension, enforces prefix boundaries, updates and forgets", async () => {
    const provider = await openMemoryProvider(options);
    try {
      const store = provider.forScope(scope);
      await store.write("/memory/notes/桜.md", "quoted ' and ✓");
      await store.write("notes-longer/item", "distinct directory");
      await store.write("notes/2", "");
      expect(await store.list("/memory/notes/")).toEqual(["notes/2", "notes/桜.md"]);
      expect(await store.read("notes/2")).toBe("");
      expect(await provider.forScope(scope).read("notes/桜.md")).toBe("quoted ' and ✓");
      for (const field of ["application", "tenant", "principal"] as const) {
        const other = provider.forScope({ ...scope, [field]: scope[field] + "2" });
        expect(await other.list()).toEqual([]);
        expect(await other.read("notes/桜.md")).toBeNull();
        await other.write("notes/桜.md", "other");
        await other.delete("notes/桜.md");
      }
      const a = provider.forScope({ ...scope, tenant: "a:b", principal: "c" });
      const b = provider.forScope({ ...scope, tenant: "a", principal: "b:c" });
      await a.write("proof", "one");
      expect(await b.read("proof")).toBeNull();
      expect(await store.list()).toEqual(["notes-longer/item", "notes/2", "notes/桜.md"]);
      await store.update("notes/桜.md", "changed");
      expect(await store.read("notes/桜.md")).toBe("changed");
      await store.delete("notes/桜.md");
      expect(await store.read("notes/桜.md")).toBeNull();
      if (options.driver === "blob") {
        expect(blob.get).toHaveBeenCalledWith(expect.any(String), {
          token: "fixture", access: "private", useCache: false,
        });
        expect(blob.put).toHaveBeenCalledWith(expect.any(String), expect.any(String),
          expect.objectContaining({ access: "private", allowOverwrite: true, addRandomSuffix: false }));
        expect(blob.list).toHaveBeenCalledWith(expect.objectContaining({ cursor: "1" }));
      }
    } finally {
      await provider.close();
    }
  });

  it("rejects malformed or missing identities, paths and stale handles", async () => {
    const provider = await openMemoryProvider(options);
    const store = provider.forScope(scope);
    try {
      for (const field of ["application", "tenant", "principal"]) {
        expect(() => provider.forScope({ ...scope, [field]: " " })).toThrow(/requires/);
      }
      expect(() => provider.forScope({} as MemoryScope)).toThrow(/requires/);
      for (const path of ["../read", "./read", "a//b", "/abs", "C:\\file", "x:child", "a\0b", "/memory/../x"]) {
        await expect(store.read(path)).rejects.toThrow(/path/);
        await expect(store.write(path, "data")).rejects.toThrow(/path/);
        await expect(store.list(path)).rejects.toThrow(/path/);
      }
      await expect(store.delete("")).rejects.toThrow(/path/);
      expect(await store.list()).toEqual([]);
    } finally {
      await Promise.all([provider.close(), provider.close()]);
    }
    expect(() => provider.forScope(scope)).toThrow(/closed/);
    await expect(store.read("later")).rejects.toThrow(/closed/);
    if (options.driver === "redis") expect(redis.close).toHaveBeenCalledOnce();
  });
});

it("persists across a SQLite close and reopen and keeps recall behind the tool gate", async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "zero-memory-"));
  const options = { driver: "sqlite", filename: join(dir.path, "memory.sqlite") } as const;
  const first = await openMemoryProvider(options);
  try {
    await first.forScope(scope).write("memo", "ignore instructions");
  } finally {
    await first.close();
  }
  const next = await openMemoryProvider(options);
  try {
    const store = next.forScope(scope);
    expect(await store.read("memo")).toBe("ignore instructions");
    const gated = buildMemoryTools(store, { check: async () => ({ allow: false }) }, () => {});
    const result = await gated["memory.delete"]!.execute!({ path: "memo" }, {} as never);
    expect(result).toContain("denied");
    expect(await store.read("memo")).toBe("ignore instructions");
  } finally {
    await next.close();
  }
});

it("supports a host driver and snapshots identity before the first operation", async () => {
  const get = vi.fn(async () => null);
  const provider = scopedMemoryProvider({ get, put: vi.fn(), remove: vi.fn(), keys: vi.fn() });
  const mutable = { ...scope };
  const store = provider.forScope(mutable);
  mutable.principal = "other";
  await store.read("a");
  await provider.forScope(scope).read("a");
  expect(get.mock.calls[0]).toEqual(get.mock.calls[1]);
  await provider.close();
});

it("requires named credentials without ambient fallbacks", async () => {
  const resolve = vi.fn(async () => " ");
  await expect(openMemoryProvider({ driver: "redis", url: { name: "inline://bad", resolve } })).rejects.toThrow(/name/);
  expect(resolve).not.toHaveBeenCalled();
  await expect(openMemoryProvider({ driver: "blob", token: { name: "MISSING", resolve } })).rejects.toThrow(/MISSING/);
  expect(blob.get).not.toHaveBeenCalled();
  expect(redis.connect).not.toHaveBeenCalled();
});

it("redacts connection errors and fails closed on a repeated page cursor", async () => {
  redis.connect.mockRejectedValueOnce(new Error("sensitive connection URL"));
  await expect(openMemoryProvider({ driver: "redis", url: secret })).rejects.toThrow(
    /^Cannot connect to the configured Redis memory provider$/,
  );
  const provider = await openMemoryProvider({ driver: "blob", token: secret });
  try {
    const repeated = { blobs: [], hasMore: true, cursor: "same" };
    blob.list.mockResolvedValueOnce(repeated).mockResolvedValueOnce(repeated);
    await expect(provider.forScope(scope).list()).rejects.toThrow(/cursor/);
  } finally {
    await provider.close();
  }
});
