/** 070 · A host-owned OpenFeature domain. No registry or default provider mutation. */
import type { ReleaseSource } from "./index.js";

type Read<T> = (key: string, fallback: T, context: Record<string, string>) =>
  Promise<{ value: T; reason?: string; errorCode?: string }>;
export interface FeatureClient {
  getBooleanDetails: Read<boolean>;
  getNumberDetails: Read<number>;
  getStringDetails: Read<string>;
}

export function openFeature(client: FeatureClient): ReleaseSource {
  return { async read(d, scope) {
    const context = { ...scope };
    const result = d.kind === "integer" ? await client.getNumberDetails(d.key, d.fallback, context)
      : d.kind === "variant" ? await client.getStringDetails(d.key, d.fallback, context)
      : await client.getBooleanDetails(d.key, d.fallback, context);
    if (result.errorCode === "FLAG_NOT_FOUND") return undefined;
    if (result.errorCode === "TYPE_MISMATCH") return null;
    if (result.errorCode || result.reason === "ERROR") throw new Error("Flag unavailable");
    return result.value;
  } };
}
