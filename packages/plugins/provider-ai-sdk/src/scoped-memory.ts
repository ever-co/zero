/**
 * Provider-independent, principal-scoped memory for §16b.2, 027 FR-008 and 057 FR-004.
 * The host owns the driver. Agent turns receive only the scoped MemoryStore, never
 * credentials or a scope selector. All model access still passes through buildMemoryTools.
 */
import { createHash } from "node:crypto";
import type { MemoryStore } from "./tokens.js";

export interface MemoryScope {
  readonly application: string;
  readonly tenant: string;
  readonly principal: string;
}

/** One host-owned resource shared by many independent, authenticated turns. */
export interface ScopedMemoryProvider {
  forScope(scope: MemoryScope): MemoryStore;
  close(): Promise<void>;
}

/** Key-value operations for a single physical backend. Never exposed to an agent. */
export interface MemoryDriver {
  get(namespace: string, key: string): Promise<string | null>;
  put(namespace: string, key: string, value: string): Promise<void>;
  remove(namespace: string, key: string): Promise<void>;
  keys(namespace: string): Promise<string[]>;
  close?(): Promise<void>;
}

function namespaceFor({ application, tenant, principal }: MemoryScope): string {
  const ids = [application, tenant, principal];
  if (ids.some(id => typeof id !== "string" || !id.trim() || /[\ud800-\udfff]/u.test(id))) {
    throw new Error("Memory requires application, tenant and principal IDs");
  }
  // Serialize the tuple before hashing so separators inside IDs never alias another scope.
  const hash = createHash("sha256").update(JSON.stringify(ids)).digest("hex");
  return "ever-zero-memory-v1-" + hash;
}

function notePath(input: string, listing = false): string {
  const path = input.replace(/^\/memory\//, "");
  const value = listing ? path.replace(/\/$/, "") : path;
  if (listing && (input === "/memory" || path === "")) return "";
  if (
    /[\ud800-\udfff]/u.test(value) || Buffer.byteLength(value) > 600 ||
    /[\\:\x00-\x1f\x7f]/.test(value) ||
    value.split("/").some(part => !part || part === "." || part === "..")
  ) {
    throw new Error("Invalid memory note path");
  }
  return value;
}

export function scopedMemoryProvider(driver: MemoryDriver): ScopedMemoryProvider {
  let closing: Promise<void> | undefined;
  function checkOpen(): void {
    if (closing) throw new Error("Memory provider is closed");
  }

  return {
    close() {
      return (closing ??= Promise.resolve().then(() => driver.close?.()));
    },
    forScope(scope) {
      checkOpen();
      const namespace = namespaceFor(scope);
      const put = async (path: string, contents: string): Promise<void> => {
        checkOpen();
        if (typeof contents !== "string" || /[\ud800-\udfff]/u.test(contents)) {
          throw new Error("Expected UTF-8 memory contents");
        }
        await driver.put(namespace, notePath(path), contents);
      };
      return {
        async read(path) {
          checkOpen();
          return driver.get(namespace, notePath(path));
        },
        write: put,
        update: put,
        async delete(path) {
          checkOpen();
          await driver.remove(namespace, notePath(path));
        },
        async list(prefix = "") {
          checkOpen();
          const base = notePath(prefix, true);
          const keys = await driver.keys(namespace);
          return keys.filter(key => !base || key === base || key.startsWith(base + "/")).sort();
        },
      };
    },
  };
}
