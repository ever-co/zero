/** 057 FR-001. Offline inventory and routing invariants. */
import { describe, expect, it } from "vitest";
import { integrationEndpoint, listIntegrations, resolveIntegration } from "../src/index.js";

describe("optional integrations", () => {
  it("uses unambiguous exact IDs across all five groups", () => {
    const items = listIntegrations();
    expect(new Set(items.map((i) => i.id)).size).toBe(135);
    expect(items.filter((i) => i.installation === "registry")).toHaveLength(133);
    expect(items.filter((i) => i.kind === "channel")).toHaveLength(29);
    expect(items.filter((i) => i.kind === "connection")).toHaveLength(72);
    expect(items.filter((i) => i.kind === "extension")).toHaveLength(14);
    expect(items.filter((i) => i.kind === "memory")).toHaveLength(8);
    expect(items.filter((i) => i.kind === "instrumentation")).toHaveLength(12);
    expect(listIntegrations("DaTaDog").map((i) => i.id)).toEqual(["connection/datadog", "instrumentation/datadog"]);
    for (const item of items) {
      expect(item.id).toMatch(/^[a-z]+\/[a-z0-9-]+$/);
      expect(resolveIntegration(item.id)).toBe(item);
      if (item.kind === "connection") {
        const endpoint = integrationEndpoint(item.id, "example");
        expect(endpoint.protocol).toBe("https:");
        expect(endpoint.username + endpoint.password + endpoint.hash).toBe("");
      }
    }
  });

  it("rejects unlisted destinations and non-DNS shop substitutions", () => {
    for (const id of ["connection/", "__proto__", "channel/../slack", "https://example.org", "slack"]) {
      expect(() => resolveIntegration(id)).toThrow();
    }
    for (const shop of [undefined, "/path", "evil.com", "abc@evil.com", "-invalid"]) {
      expect(() => integrationEndpoint("connection/shopify", shop)).toThrow();
    }
    expect(integrationEndpoint("connection/shopify", "my-shop").host).toBe("my-shop.myshopify.com");
  });
});


it("separates the provider's additional tools and configuration from the public directory", () => {
  const items = listIntegrations("", { all: true });
  expect(new Set(items.map(item => item.id)).size).toBe(152);
  expect(items.filter(item => item.installation === "registry")).toHaveLength(146);
  expect(listIntegrations("tool/", { all: true })).toHaveLength(12);
  for (const item of items) expect(resolveIntegration(item.id)).toBe(item);
  expect(resolveIntegration("channel/recall").kind).toBe("channel");
  expect(resolveIntegration("tool/no_reply").kind).toBe("tool");
  expect(() => integrationEndpoint("tool/web_fetch")).toThrow("connection ID");
});
