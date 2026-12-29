/** §7, §10, 058 FR-001..003. Both hosts consume the same web-v1 vectors. */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createRuntime, decideWebRequest } from "../src/index.js";
import { makeFakeAgent, makeFakeGrounding, makeFakeRender, makeProviders, planFor } from "./fakes.js";

const fixtures = readFileSync(new URL("./fixtures/web-v1.tsv", import.meta.url), "utf8")
  .trimEnd().split(/\r?\n/).slice(1).map((line) => line.split("\t"));

describe("portable web-v1 policy", () => {
  it.each(fixtures)("%s", (_name, method, accept, credentials, privateRoute, status, media, body, shared) => {
    const result = decideWebRequest({
      method, accept: accept === "-" ? null : accept, credentials: credentials === "1", privateRoute: privateRoute === "1",
    });
    expect(result.status).toBe(Number(status));
    expect(result.status === 200 ? result.mediaType : "-").toBe(media);
    expect(result.sendBody).toBe(body === "1");
    expect(result.shared).toBe(shared === "1");
  });
});

const webRoutes = { "/jobs": "public", "/inbox": "private" } as const;
const request = (headers: Record<string, string> = {}, method = "GET", path = "/jobs") =>
  new Request("https://site.test" + path, { method, headers });

describe("document dispatch through Runtime.handle", () => {
  it("uses one validated plan for browser and machine audiences and suppresses HEAD bodies", async () => {
    const onCall = vi.fn();
    const runtime = createRuntime(makeProviders({ agent: makeFakeAgent({ onCall }) }), { webRoutes });
    const first = await runtime.handle(request({ accept: "application/json;q=0, text/html", "user-agent": "curl" }));
    expect(await first.text()).toContain("audience=human-html");
    expect(first.headers.get("vary")).toContain("Accept");
    expect(first.headers.get("cache-control")).toBe("no-cache");
    const agent = await runtime.handle(request({ accept: "application/json, text/markdown;q=0.1" }));
    expect(agent.headers.get("content-type")).toContain("application/json");
    expect(await agent.text()).toContain("audience=agent-json");
    const head = await runtime.handle(request({ accept: "text/markdown" }, "HEAD"));
    expect(head.status).toBe(200);
    expect(head.headers.get("content-type")).toContain("text/markdown");
    expect(head.body).toBeNull();
    expect(onCall).toHaveBeenCalledTimes(1);
  });

  it("isolates cookie and bearer renders even on the same URL with a primed public plan", async () => {
    let count = 0;
    const providers = makeProviders({
      grounding: makeFakeGrounding({ withEmbed: true }),
      agent: {
        ...makeFakeAgent(),
        async *stream() {
          yield planFor("request-" + ++count) as never;
        },
      },
    });
    const onGenerationTrace = vi.fn();
    const runtime = createRuntime(providers, { webRoutes, onGenerationTrace });
    expect(await (await runtime.handle(request())).text()).toContain("request-1");
    const reads = vi.spyOn(providers.cache, "getExact");
    const writes = vi.spyOn(providers.cache, "setExact");
    const semanticReads = vi.spyOn(providers.cache, "searchSemantic");
    const semanticWrites = vi.spyOn(providers.cache, "indexSemantic");
    const responses = await Promise.all([
      runtime.handle(request({ cookie: "session=alice" })),
      runtime.handle(request({ authorization: "Bearer example" })),
      runtime.handle(request({ cookie: "" })),
    ]);
    const results = new Set<string>();
    for (const response of responses) {
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(response.headers.get("x-ever-cache")).toBe("miss");
      results.add(await response.text());
    }
    expect(results.size).toBe(3);
    expect(count).toBe(4);
    expect(reads).not.toHaveBeenCalled();
    expect(writes).not.toHaveBeenCalled();
    expect(semanticReads).not.toHaveBeenCalled();
    expect(semanticWrites).not.toHaveBeenCalled();
    expect(onGenerationTrace).toHaveBeenCalledTimes(1);
    expect(await (await runtime.handle(request())).text()).toContain("request-1");
  });

  it("honors host authentication and private routes without relying on headers", async () => {
    const onCall = vi.fn();
    const runtime = createRuntime(makeProviders({ agent: makeFakeAgent({ onCall }) }), {
      webRoutes, cohort: { authSource: ({ path }) => ({ authenticated: path === "/jobs" }) },
    });
    for (const path of ["/inbox", "/jobs", "/inbox", "/jobs"]) {
      const result = await runtime.handle(request({}, "GET", path));
      expect(result.headers.get("cache-control")).toBe("private, no-store");
      expect(result.headers.get("x-ever-cache")).toBe("miss");
      await result.text();
    }
    expect(onCall).toHaveBeenCalledTimes(4);
  });

  it("rejects unsupported requests before grounding and leaves other routes unchanged", async () => {
    const onRetrieve = vi.fn();
    const runtime = createRuntime(makeProviders({ grounding: makeFakeGrounding({ onRetrieve }) }), { webRoutes });
    const rejected = await runtime.handle(request({}, "POST"));
    expect(rejected.status).toBe(405);
    expect(rejected.headers.get("allow")).toBe("GET, HEAD");
    expect((await runtime.handle(request({ accept: "image/png" }))).status).toBe(406);
    expect(onRetrieve).not.toHaveBeenCalled();
    const legacy = await runtime.handle(request({ accept: "image/png" }, "GET", "/untouched"));
    expect(legacy.status).toBe(200);
    expect(legacy.headers.has("vary")).toBe(false);
  });

  it("rejects a mismatched projection before writing and applies HEAD even on errors", async () => {
    const render = makeFakeRender();
    const providers = makeProviders({
      render: { ...render, project: (plan) => render.project(plan, "human-html") },
    });
    const runtime = createRuntime(providers, { webRoutes });
    const writes = vi.spyOn(providers.cache, "setExact");
    const result = await runtime.handle(request({ accept: "application/json" }, "HEAD"));
    expect(result.status).toBe(500);
    expect(result.body).toBeNull();
    expect(result.headers.get("cache-control")).toBe("private, no-store");
    expect(writes).not.toHaveBeenCalled();
  });
});
