/** Zone tag purges for versioned public files. Spec 058 FR-016, §15.3. */
import type { PageEdge } from "@ever-zero/runtime";

function assertTag(tag: string) {
  if (!/^ezp1-[a-f0-9]{64}$/.test(tag)) throw new TypeError("Invalid page tag");
}

export interface CloudflarePageEdgeOptions {
  readonly zoneId: string;
  /** Resolve the zone-scoped cache purge token on demand, including on retries. */
  readonly token: () => string | Promise<string>;
  readonly ttlSeconds?: number;
  readonly fetch?: typeof globalThis.fetch;
}

export function createCloudflarePageEdge({
  zoneId, token, ttlSeconds = 60, fetch = globalThis.fetch,
}: CloudflarePageEdgeOptions): PageEdge {
  if (!/^[a-f0-9]{32}$/i.test(zoneId)) throw new TypeError("Expected a zone ID");
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 1 || ttlSeconds > 86400) {
    throw new RangeError("Invalid page cache lifetime");
  }
  return {
    headers(tag) {
      assertTag(tag);
      return {
        "Cloudflare-CDN-Cache-Control": `public, max-age=${ttlSeconds}`,
        "Cache-Tag": tag,
      };
    },
    async purge(tag) {
      assertTag(tag);
      try {
        const bearer = await token();
        if (typeof bearer !== "string" || !/^[!-~]+$/.test(bearer)) throw new Error();
        const response = await fetch(`https://api.cloudflare.com/client/v4/zones/${zoneId}/purge_cache`, {
          method: "POST",
          headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
          redirect: "error", signal: AbortSignal.timeout(10_000),
          body: JSON.stringify({ tags: [tag] }),
        });
        if (!response.ok) {
          await response.body?.cancel();
          throw new Error();
        }
        const reply: unknown = await response.json();
        if (!reply || typeof reply !== "object" || !("success" in reply) || reply.success !== true) throw new Error();
      } catch {
        throw new Error("Page purge failed");
      }
    },
  };
}
