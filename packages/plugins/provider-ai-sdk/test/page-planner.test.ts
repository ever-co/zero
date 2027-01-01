/** Exercise the installed SDK against a deterministic compatible transport. */
import { afterEach, expect, it, vi } from "vitest";
import { pageLayoutSchema } from "@ever-zero/core";
import { createPagePlanner, resolveOpenAICompatibleGateway } from "../src/index.js";
import { fakeConfig } from "./fixtures.js";

const resolve = () => resolveOpenAICompatibleGateway(fakeConfig(), { baseURL: "https://planner.invalid/v1" });
const request = { prompt: "Arrange", schema: pageLayoutSchema(["pickup"]) };
const layout = { sections: [{ id: "pickup", format: "steps" }] };
function response(finish = "stop", tokens = 24, refusal?: string) {
  return Response.json({
    id: "fixture", created: 1, model: "fixture",
    choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(layout), refusal }, finish_reason: finish }],
    usage: { prompt_tokens: 10, completion_tokens: tokens, total_tokens: tokens + 10 },
  });
}
afterEach(() => vi.unstubAllGlobals());

it("sends a single closed schema through the selected model", async () => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => response());
  vi.stubGlobal("fetch", fetch);
  const gateway = resolve();
  const model = gateway.chain[0]!;
  const planner = createPagePlanner(gateway, { model, maxTokens: 512 });
  expect(await planner(request)).toEqual(layout);
  expect(fetch).toHaveBeenCalledOnce();
  const [url, options] = fetch.mock.calls[0]!;
  expect(url).toBe("https://planner.invalid/v1/chat/completions");
  const body = JSON.parse(String(options.body));
  expect(body).toMatchObject({
    model, max_tokens: 512,
    messages: [{ role: "user", content: request.prompt }],
    response_format: { type: "json_schema", json_schema: {
      name: "ever_page_layout", strict: true, schema: request.schema,
    } },
  });
  expect(body.tools).toBeUndefined();
});

it("applies the window to the schema and confines refusal to one call", async () => {
  const fetch = vi.fn(async () => response());
  vi.stubGlobal("fetch", fetch);
  const gateway = resolve();
  const count = vi.fn().mockReturnValueOnce(5000).mockReturnValue(100);
  const planner = createPagePlanner(gateway, {
    model: gateway.chain[0]!, maxTokens: 512,
    modelWindow: () => ({ capacityTokens: 2048, outputTokens: 128, count }),
  });
  await expect(planner(request)).rejects.toThrow("Page model unavailable");
  expect(count.mock.calls[0]![0]).toContain("pickup");
  expect(fetch).not.toHaveBeenCalled();
  expect(await planner(request)).toEqual(layout);
  fetch.mockImplementationOnce(async () => response("stop", 129));
  await expect(planner(request)).rejects.toThrow("Page model unavailable");
});

it("rejects cancellation, truncation, refusal, invalid budgets and network failures without retry", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(response("length"))
    .mockResolvedValueOnce(response("stop", 24, "no"))
    .mockResolvedValueOnce(response("stop", 101))
    .mockRejectedValueOnce(Error("private host diagnostics"));
  vi.stubGlobal("fetch", fetch);
  const gateway = resolve();
  const model = gateway.chain[0]!;
  const planner = createPagePlanner(gateway, { model, maxTokens: 100 });
  expect(() => createPagePlanner(gateway, { model: "other", maxTokens: 512 })).toThrow();
  expect(() => createPagePlanner(gateway, { model, maxTokens: 0 })).toThrow();
  await expect(planner(request, AbortSignal.abort())).rejects.toThrow("Page model unavailable");
  expect(fetch).not.toHaveBeenCalled();
  for (let i = 1; i <= 4; i++) {
    await expect(planner(request)).rejects.toMatchObject({ message: "Page model unavailable" });
    expect(fetch).toHaveBeenCalledTimes(i);
  }
});
