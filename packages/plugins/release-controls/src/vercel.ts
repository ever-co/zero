/** 070 · Optional Vercel Flags and Global Config clients, scoped by the server. */
import type { ReleaseScope, ReleaseSource } from "./index.js";

// Each host can install just one SDK with declaration checking enabled.
interface FlagReader {
  evaluate(key: string, fallback: string | number | boolean, entities: { release: ReleaseScope }):
    Promise<{ value?: unknown; reason: string; errorCode?: string }>;
}
interface ConfigReader {
  get(key: string): Promise<unknown>;
}

export function vercelFlags(client: FlagReader): ReleaseSource {
  return { async read(setting, scope) {
    const result = await client.evaluate(setting.key, setting.fallback, { release: { ...scope } });
    if (result.errorCode === "FLAG_NOT_FOUND") return undefined;
    if (result.reason === "error") throw new Error("Flag unavailable");
    return result.value;
  } };
}

export function vercelConfig(client: ConfigReader): ReleaseSource {
  return { read: setting => client.get(setting.key) };
}
