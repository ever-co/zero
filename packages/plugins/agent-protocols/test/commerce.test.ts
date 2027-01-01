/** 068 FR-005. No automatic discovery, checkout or account data. */
import { expect, it, vi } from "vitest";
import { createCommerceDiscovery } from "../src/index.js";

const origin = "https://shop.example";
const endpoint = origin + "/public/common";
const url = origin + "/.well-known/ucp";

it("publishes only the configured common service and revokes discovery immediately", async () => {
  const publish = vi.fn(async () => true);
  const config = { origin, endpoint, publish, private: "private controls" };
  const discover = createCommerceDiscovery(config);
  config.endpoint = "https://other.example";
  const get = await discover(new Request(url, { headers: { "x-example": "private caller" } }));
  expect(get.status).toBe(200);
  const raw = await get.text();
  expect(raw).not.toContain("private");
  const { ucp } = JSON.parse(raw);
  expect(ucp.payment_handlers).toEqual({});
  expect(Object.keys(ucp.capabilities)).toEqual(["dev.ucp.common.ask"]);
  expect(ucp.services["dev.ucp.common"][0]).toMatchObject({ transport: "rest", endpoint });
  const head = await discover(new Request(url, { method: "HEAD" }));
  expect(head.headers.get("content-length")).toBe(String(Buffer.byteLength(raw)));
  expect(await head.text()).toBe("");
  publish.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error("host detail"));
  for (let i = 0; i < 2; i++) expect((await discover(new Request(url))).status).toBe(404);
});

it("rejects foreign, private, ambiguous and action destinations", async () => {
  const publish = vi.fn(() => true);
  for (const invalid of ["http://shop.example", "https://user@shop.example", endpoint + "?private",
      endpoint + "#fragment", url, "https://other.example/common", "relative"]) {
    expect(() => createCommerceDiscovery({ origin, endpoint: invalid, publish })).toThrow("Invalid commerce service");
  }
  const discover = createCommerceDiscovery({ origin, endpoint, publish });
  for (const other of [url + "?token", "https://other.example/.well-known/ucp", endpoint + "/checkout"]) {
    expect((await discover(new Request(other))).status).toBe(404);
  }
  expect((await discover(new Request(url, { method: "POST" }))).status).toBe(405);
  expect(publish).not.toHaveBeenCalled();
});
