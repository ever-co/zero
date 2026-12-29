/** Versioned public files only. Spec 058 FR-016, §15.3. */
import type { PageEdge } from "@ever-zero/runtime";

function assertTag(tag: string) {
  if (!/^ezp1-[a-f0-9]{64}$/.test(tag)) throw new TypeError("Invalid page tag");
}

/** The SDK resolves silently when the hosting bridge has no purge API. Fail closed instead. */
function hasPurgeContext(): boolean {
  const bridge = Reflect.get(globalThis, Symbol.for("@vercel/request-context")) as
    { get?: () => { purge?: { dangerouslyDeleteByTag?: unknown } } | undefined } | undefined;
  return typeof bridge?.get?.()?.purge?.dangerouslyDeleteByTag === "function";
}

export function createVercelPageEdge(ttlSeconds = 60): PageEdge {
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 1 || ttlSeconds > 86400) {
    throw new RangeError("Invalid page cache lifetime");
  }
  return {
    headers(tag) {
      assertTag(tag);
      return {
        "Vercel-CDN-Cache-Control": `public, max-age=${ttlSeconds}`,
        "Vercel-Cache-Tag": tag,
      };
    },
    async purge(tag) {
      assertTag(tag);
      const sdk = await import("vercel-functions-sdk");
      if (!hasPurgeContext()) throw new Error("Page purge context unavailable");
      try { await sdk.dangerouslyDeleteByTag(tag); }
      catch { throw new Error("Page purge failed"); }
    },
  };
}
