/** §15.3, spec 058 FR-016. No network or provider account required. */
import { expect, it, vi } from "vitest";
import { createCloudflarePageEdge } from "./page-edge.js";

const zoneId = "a".repeat(32);
const tag = "ezp1-" + "0".repeat(64);

it("purges only a scoped tag, resolves a fresh token and checks the provider envelope", async () => {
  const token = vi.fn(() => "local-only");
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ success: true }))
    .mockResolvedValueOnce(Response.json({ success: false }))
    .mockResolvedValueOnce(new Response("internal", { status: 429 }))
    .mockResolvedValueOnce(new Response("invalid"))
    .mockRejectedValueOnce(new Error("details"));
  const edge = createCloudflarePageEdge({ zoneId, token, fetch: send });
  expect(edge.headers(tag)).toEqual({
    "Cache-Tag": tag,
    "Cloudflare-CDN-Cache-Control": "public, max-age=60",
  });
  await expect(edge.purge("all")).rejects.toThrow("tag");
  expect(token).not.toHaveBeenCalled();
  await edge.purge(tag);
  expect(send).toHaveBeenCalledWith(
    `https://api.cloudflare.com/client/v4/zones/${zoneId}/purge_cache`,
    expect.objectContaining({ method: "POST", redirect: "error", body: JSON.stringify({ tags: [tag] }),
      headers: { authorization: "Bearer local-only", "content-type": "application/json" } }),
  );
  for (let i=0; i<4; i++) await expect(edge.purge(tag)).rejects.toThrow(/^Page purge failed$/);
  expect(token).toHaveBeenCalledTimes(5);
  expect(() => createCloudflarePageEdge({ zoneId: "other/zone", token })).toThrow("zone ID");
  expect(() => createCloudflarePageEdge({ zoneId, token, ttlSeconds: 1.5 })).toThrow("lifetime");
});
