/**
 * Optional server-side memory adapters (§16b.2, 057 FR-004).
 * Load only the chosen driver. Hosts supply their own least-privilege secret handles.
 */
import type { SecretHandle } from "./secrets.js";
import {
  scopedMemoryProvider,
  type MemoryDriver,
  type ScopedMemoryProvider,
} from "./scoped-memory.js";

export type MemoryProviderOptions =
  | { readonly driver: "sqlite"; readonly filename: string }
  | { readonly driver: "redis"; readonly url: SecretHandle; readonly onError?: () => void }
  | { readonly driver: "blob"; readonly token: SecretHandle };

async function requiredSecret(handle: SecretHandle): Promise<string> {
  if (!/^[A-Z][A-Z0-9_]*$/.test(handle.name)) throw new Error("Expected a memory secret name");
  const value = (await handle.resolve())?.trim();
  if (!value) throw new Error("Missing memory provider secret: " + handle.name);
  return value;
}

async function sqliteDriver(filename: string): Promise<MemoryDriver> {
  if (!filename.trim()) throw new Error("Memory requires a SQLite filename");
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(filename);
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS ever_zero_memory (
      scope TEXT NOT NULL, path TEXT NOT NULL, note TEXT NOT NULL,
      PRIMARY KEY (scope, path)
    ) STRICT, WITHOUT ROWID`);
    const get = db.prepare("SELECT note FROM ever_zero_memory WHERE scope = ? AND path = ?");
    const put = db.prepare(`INSERT INTO ever_zero_memory (scope, path, note) VALUES (?, ?, ?)
      ON CONFLICT(scope, path) DO UPDATE SET note = excluded.note`);
    const remove = db.prepare("DELETE FROM ever_zero_memory WHERE scope = ? AND path = ?");
    const keys = db.prepare("SELECT path FROM ever_zero_memory WHERE scope = ?");
    return {
      async get(scope, key) {
        const row = get.get(scope, key);
        return row ? String(row.note) : null;
      },
      async put(scope, key, value) { put.run(scope, key, value); },
      async remove(scope, key) { remove.run(scope, key); },
      async keys(scope) { return keys.all(scope).map(row => String(row.path)); },
      async close() { db.close(); },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

async function redisDriver(url: string, onError?: () => void): Promise<MemoryDriver> {
  const { createClient } = await import("redis");
  // A raw URL parse or connection error can include the credential.
  const connect = async () => {
    const client = createClient({ url, socket: { reconnectStrategy: false }, disableOfflineQueue: true });
    client.on("error", () => onError?.());
    await client.connect();
    return client;
  };
  const client = await connect().catch(() => {
    throw new Error("Cannot connect to the configured Redis memory provider");
  });
  return {
    async get(scope, key) { return (await client.hGet(scope, key)) ?? null; },
    async put(scope, key, value) { await client.hSet(scope, key, value); },
    async remove(scope, key) { await client.hDel(scope, key); },
    async keys(scope) { return client.hKeys(scope); },
    async close() { if (client.isOpen) await client.close(); },
  };
}

async function blobDriver(token: string): Promise<MemoryDriver> {
  const { get, put, del, list } = await import("@vercel/blob");
  // Encode the whole logical path so a note cannot name another namespace or a URL.
  const path = (scope: string, key: string) => scope + "/" + Buffer.from(key).toString("base64url");
  return {
    async get(scope, key) {
      const result = await get(path(scope, key), { access: "private", useCache: false, token });
      if (!result) return null;
      if (!result.stream) throw new Error("Private memory read returned no body");
      return Buffer.from(await new Response(result.stream).arrayBuffer()).toString("utf8");
    },
    async put(scope, key, value) {
      await put(path(scope, key), value, {
        token, access: "private", addRandomSuffix: false, allowOverwrite: true,
        contentType: "text/plain; charset=utf-8",
      });
    },
    async remove(scope, key) { await del(path(scope, key), { token }); },
    async keys(scope) {
      const prefix = scope + "/";
      const keys = new Set<string>();
      const seen = new Set<string>();
      let cursor: string | undefined;
      do {
        const page = await list({ prefix, cursor, token });
        for (const { pathname } of page.blobs) {
          if (!pathname.startsWith(prefix)) continue;
          const key = Buffer.from(pathname.slice(prefix.length), "base64url").toString();
          if (key && path(scope, key) === pathname) keys.add(key);
        }
        if (!page.hasMore) break;
        if (!page.cursor || seen.has(page.cursor)) throw new Error("Invalid memory page cursor");
        seen.add(page.cursor);
        cursor = page.cursor;
      } while (cursor);
      return [...keys];
    },
  };
}

export async function openMemoryProvider(options: MemoryProviderOptions): Promise<ScopedMemoryProvider> {
  switch (options.driver) {
    case "sqlite":
      return scopedMemoryProvider(await sqliteDriver(options.filename));
    case "redis":
      return scopedMemoryProvider(await redisDriver(await requiredSecret(options.url), options.onError));
    case "blob":
      return scopedMemoryProvider(await blobDriver(await requiredSecret(options.token)));
    default:
      throw new Error("Unknown memory driver");
  }
}
