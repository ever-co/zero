import type { GenOpts, ToolSet } from "@ever-zero/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRecall, recallNamespace, recallTool, type RecallOptions } from "../src/index.js";

const scope = { application: "site", tenant: "org", principal: "alex" };
const config: RecallOptions = {
  scope, allow: () => true,
  source: {
    kind: "lexical", notes: [
      { scope, id: "c", text: "Green tea" },
      { scope, id: "b", text: "Tea" },
      { scope, id: "a", text: "GREEN and black tea" },
      { scope: { ...scope, tenant: "another" }, id: "d", text: "green tea" },
    ],
  },
};
const http = vi.fn<typeof fetch>();
beforeEach(() => { vi.stubGlobal("fetch", http.mockReset()); });
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  expect(http).not.toHaveBeenCalled();
});

describe("local recall", () => {
  it("uses a stable namespace for a tuple and distinguishes ambiguous boundaries", () => {
    const first = recallNamespace(scope);
    expect(first).toMatch(/^ever-zero-memory-v1-[0-9a-f]{64}$/);
    expect(recallNamespace({ ...scope })).toBe(first);
    for (const key of ["application", "tenant", "principal"]) {
      expect(recallNamespace({ ...scope, [key]: "other" })).not.toBe(first);
      expect(() => recallNamespace({ ...scope, [key]: " " })).toThrow(/configuration/);
    }
    expect(recallNamespace({ ...scope, tenant: "a/b", principal: "c" }))
      .not.toBe(recallNamespace({ ...scope, tenant: "a", principal: "b/c" }));
  });

  it("ranks unique Unicode terms, breaks ties by id and excludes foreign records", async () => {
    const recall = createRecall(config);
    const matches = await recall.search({ query: "green ＴＥＡ tea" });
    expect(matches.map(hit => [hit.id, hit.score])).toEqual([["a", 1], ["c", 1], ["b", .5]]);
    expect(matches[0]?.source).toBe("lexical");
    expect(await recall.search({ query: "herbal" })).toEqual([]);
    expect(await recall.search({ query: "tea", limit: 1 })).toHaveLength(1);
    expect(Object.isFrozen(matches)).toBe(true);
    expect(Object.isFrozen(matches[0])).toBe(true);
  });

  it("detaches notes and owner at binding and consults live permissions before release", async () => {
    const owner = { ...scope };
    const note = { scope: owner, id: "n", text: "Private memo" };
    const allow = vi.fn<RecallOptions["allow"]>(() => true);
    const recall = createRecall({ scope: owner, allow, source: { kind: "lexical", notes: [note] } });
    owner.tenant = "changed";
    note.text = "changed";
    const [hit] = await recall.search({ query: "memo" });
    expect(hit?.text).toBe("Private memo");
    expect(allow.mock.calls[0]![0]).toEqual(scope);
    allow.mockReturnValueOnce(true).mockReturnValueOnce(false);
    await expect(recall.search({ query: "memo" })).rejects.toMatchObject({ code: "denied" });
  });

  it("enforces input bounds and never accepts a model-selected destination", async () => {
    const allow = vi.fn(() => true);
    const recall = createRecall({ ...config, allow });
    for (const input of [
      { query: "" }, { query: "a".repeat(2049) }, { query: "💡".repeat(513) },
      { query: "memo", limit: 0 }, { query: "memo", limit: 21 }, { query: "memo", limit: 1.5 },
      { query: "memo", url: "https://example.invalid" },
    ]) await expect(recall.search(input)).rejects.toMatchObject({ code: "request" });
    expect(allow).not.toHaveBeenCalled();
    expect(() => createRecall({ ...config, timeoutMs: Infinity })).toThrow(/configuration/);
    expect(() => createRecall({ ...config, source: { kind: "lexical", notes: Array(1025) } }))
      .toThrow(/configuration/);
  });

  it("fits a core tool set, validates direct execution and relays the turn signal", async () => {
    const turn = new AbortController();
    const tool = recallTool(createRecall(config), turn.signal);
    const tools: ToolSet = { [tool.name]: tool };
    const opts: GenOpts = { tools, signal: turn.signal };
    const wired = opts.tools!.recall!;
    const scoped = { query: "green", tenant: "another" };
    expect(await wired.inputSchema["~standard"].validate(scoped)).toHaveProperty("issues");
    await expect(wired.execute!(scoped)).rejects.toThrow(/request/);
    await expect(wired.execute!({ query: "tea", limit: 1 })).resolves.toHaveLength(1);
    turn.abort();
    await expect(wired.execute!({ query: "tea" })).rejects.toThrow(/cancelled/);
  });
});
