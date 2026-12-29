/** Current search APIs at the HTTP boundary. No provider traffic leaves this test. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRecall, recallNamespace, type RecallOptions, type RemoteSource } from "../src/index.js";

const scope = { application: "site", tenant: "north/team", principal: "alex@example.test" };
const partition = recallNamespace(scope);
const secret = vi.fn<RemoteSource["secret"]>(() => "offline-value");
const http = vi.fn<typeof fetch>();
const query = "Preferred tea?";
const request = { query, limit: 2 };

function open(kind: RemoteSource["kind"] = "mem0", options: Partial<RecallOptions> = {}) {
  return createRecall({ scope, source: { kind, secret }, allow: () => true, ...options });
}

function row(kind: RemoteSource["kind"] = "mem0") {
  return {
    id: "n-1", memory: "Green tea", metadata: { ever_zero_scope: partition, private: "excluded" },
    ...(kind === "mem0" ? { score: 0.81, user_id: partition } : { similarity: 0.81, isLatest: true }),
  };
}

beforeEach(() => {
  vi.stubGlobal("fetch", http.mockReset().mockRejectedValue(new Error("Unexpected request")));
  secret.mockReset().mockReturnValue("offline-value");
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe.each(["mem0", "supermemory"] as const)("%s read-only search", provider => {
  const sm = provider === "supermemory";
  it("uses the current scoped API, an explicit native filter and a detached evidence shape", async () => {
    const allow = vi.fn(() => true);
    http.mockResolvedValueOnce(Response.json({ results: [row(provider)], extra: "omitted" }));
    const matches = await open(provider, { allow }).search(request);
    expect(matches).toEqual([{ source: provider, id: "n-1", text: "Green tea", score: 0.81 }]);
    expect(allow).toHaveBeenCalledTimes(3);
    expect(secret).toHaveBeenCalledWith(sm ? "SUPERMEMORY_API_KEY" : "MEM0_API_KEY", expect.any(AbortSignal));
    expect(http).toHaveBeenCalledOnce();
    const [url, init] = http.mock.calls[0]!;
    expect(url).toBe(sm
      ? "https://api.supermemory.ai/ns/" + partition + "/search"
      : "https://api.mem0.ai/v3/memories/search/");
    expect(init).toMatchObject({
      method: "POST", redirect: "error", credentials: "omit", cache: "no-store",
      headers: { Authorization: (sm ? "Bearer " : "Token ") + "offline-value" },
    });
    expect(JSON.parse(String(init?.body))).toEqual(sm ? {
      query, limit: 2, searchMode: "memories",
      filter: { field: "ever_zero_scope", operator: "eq", value: partition },
    } : {
      query, top_k: 2, filters: { user_id: partition }, metadata: { ever_zero_scope: partition },
    });
    expect(String(init?.body)).not.toContain(scope.principal);
    expect(String(init?.body)).not.toContain("offline-value");
  });

  it("rejects a mixed batch on a missing or foreign scope, including native owner fields", async () => {
    for (const patch of [
      { metadata: {} }, { metadata: { ever_zero_scope: "foreign" } },
      sm ? { namespace: "other" } : { user_id: "other" },
    ]) {
      http.mockResolvedValueOnce(Response.json({ results: [
        row(provider), { ...row(provider), id: "n-2", ...patch },
      ] }));
      await expect(open(provider).search(request)).rejects.toMatchObject({ code: "scope" });
    }
  });

  it("requires permission before reading secrets, sending and releasing the response", async () => {
    await expect(open(provider, { allow: () => false }).search(request)).rejects.toThrow(/denied/);
    expect(secret).not.toHaveBeenCalled();
    const allow = vi.fn(() => false).mockReturnValueOnce(true);
    await expect(open(provider, { allow }).search(request)).rejects.toThrow(/denied/);
    expect(http).not.toHaveBeenCalled();
    allow.mockReturnValueOnce(true).mockReturnValueOnce(true);
    http.mockResolvedValueOnce(Response.json({ results: [row(provider)] }));
    await expect(open(provider, { allow }).search(request)).rejects.toThrow(/denied/);
    expect(http).toHaveBeenCalledOnce();
  });
});

it("does not follow redirects, forward blank credentials or echo provider diagnostics", async () => {
  const recall = open();
  secret.mockReturnValueOnce("  ").mockRejectedValueOnce(new Error("sensitive resolver detail"));
  await expect(recall.search(request)).rejects.toThrow(/configuration/);
  await expect(recall.search(request)).rejects.toThrow(/configuration/);
  expect(http).not.toHaveBeenCalled();
  http.mockResolvedValueOnce(Response.redirect("https://example.invalid"))
    .mockRejectedValueOnce(new Error("offline-value"))
    .mockResolvedValueOnce(new Response("offline-value", { status: 403 }))
    .mockResolvedValueOnce(Response.json({ results: [{ ...row(), memory: "reflected offline-value" }] }));
  for (const code of ["response", "transport", "response", "response"]) {
    await expect(recall.search(request)).rejects.toMatchObject({ code, message: "Recall failed (" + code + ")." });
  }
  expect(http).toHaveBeenCalledTimes(4);
  expect(http.mock.calls.every(([, options]) => options?.redirect === "error")).toBe(true);
});

it("caps streamed bytes without relying on headers and rejects malformed or over-limit evidence", async () => {
  const cancel = vi.fn();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new Uint8Array(128 * 1024 + 1)); },
    cancel,
  });
  const json = { "Content-Type": "application/json" };
  const responses = [
    new Response(stream, { headers: json }),
    new Response("{}", { headers: { ...json, "Content-Length": "1048576" } }),
    new Response("{", { headers: json }),
    Response.json({ results: [row(), row()] }),
    Response.json({ results: [{ ...row(), memory: "x".repeat(4097) }] }),
    Response.json({ results: [{ ...row(), score: 1.1 }] }),
    Response.json({ results: [row(), row(), row()] }),
  ];
  for (const response of responses) {
    http.mockResolvedValueOnce(response);
    await expect(open().search(request)).rejects.toThrow(/response/);
  }
  expect(cancel).toHaveBeenCalledOnce();
});
