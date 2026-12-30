/** 070 · Optional Vercel Flags and Global Config clients, scoped by the server. */
import type { FlagsClient } from "@vercel/flags-core";
import type { GlobalConfigClient } from "@vercel/global-config";
import type { ReleaseSource } from "./index.js";

export function vercelFlags(client: Pick<FlagsClient, "evaluate">): ReleaseSource {
  return { async read(setting, scope) {
    const result = await client.evaluate(setting.key, setting.fallback, { release: { ...scope } });
    if (result.errorCode === "FLAG_NOT_FOUND") return undefined;
    if (result.reason === "error") throw new Error("Flag unavailable");
    return result.value;
  } };
}

export function vercelConfig(client: Pick<GlobalConfigClient, "get">): ReleaseSource {
  return { read: setting => client.get(setting.key) };
}
