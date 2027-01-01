/** 064 FR-007–009. Run the same private bank cases as the Rust transport. */
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { createRecall, recallNamespace } from "../src/index.js";

const raw = readFileSync(new URL("../../../../docs/specs/064-scoped-recall/providers-v1.json", import.meta.url), "utf8");
const { identity: [application, tenant, principal], owner } = JSON.parse(raw);
const scope = { application, tenant, principal };
const fixture = JSON.parse(raw.replaceAll("{owner}", owner));
const cases: ["supermemory" | "mem0" | "hindsight", unknown[], string | number[]][] = fixture.cases;
afterEach(() => vi.unstubAllGlobals());

it("partitions UTF-8 identities the same way as the Rust conversation host", () => {
  expect(recallNamespace(scope)).toBe(owner);
  expect(recallNamespace({ ...scope, tenant: "other" })).not.toBe(owner);
});

it.each(cases.map(([kind, results, expected], index) => ({ index, kind, results, expected })))(
  "verifies $kind response $index", async ({ kind, results, expected }) => {
    const wire = fixture.providers[kind];
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json({ results }));
    vi.stubGlobal("fetch", fetch);
    const secret = vi.fn(() => "private-test-key");
    const allow = vi.fn(() => true);
    const source = kind === "hindsight" ? { kind, secret } as const : { kind, secret } as const;
    const recall = createRecall({ scope, source, allow });
    const result = recall.search({ query: fixture.query, limit: fixture.limit });
    if (typeof expected === "string") {
      await expect(result).rejects.toMatchObject({ code: expected });
    } else {
      const hits = await result;
      expect(allow).toHaveBeenCalledTimes(3);
      expect(hits.map(hit => hit.score)).toEqual(expected);
      if (hits.length) expect(hits[0]).toEqual({ source: kind, id: "one", text: "Green", score: expected[0] });
    }
    expect(secret).toHaveBeenCalledWith(wire.secret, expect.any(AbortSignal));
    expect(fetch).toHaveBeenCalledOnce();
    const [url, options] = fetch.mock.calls[0]!;
    expect(url).toBe(wire.url);
    expect(JSON.parse(String(options?.body))).toEqual(wire.body);
    expect(options).toMatchObject({
      method: "POST", redirect: "error", cache: "no-store", credentials: "omit",
      headers: { Authorization: wire.scheme + " private-test-key" },
    });
  },
);

it("enforces the bank token and response ceilings independently of the requested limit", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json({ results: Array(129).fill({}) }));
  vi.stubGlobal("fetch", fetch);
  const recall = createRecall({ scope, source: { kind: "hindsight", secret: () => "private-test-key" }, allow: () => true });
  await expect(recall.search({ query: "tea", limit: 20 })).rejects.toMatchObject({ code: "response" });
  expect(JSON.parse(String(fetch.mock.calls[0]![1]?.body)).max_tokens).toBe(4096);
});

it("ranks local terms in the same order as the Rust snapshot", async () => {
  const tests: {
    notes: [string, string, string?][];
    cases: [string, number, [string, number][]][];
  } = JSON.parse(readFileSync(new URL("../../../../docs/specs/064-scoped-recall/ranking-v1.json", import.meta.url), "utf8"));
  const notes = tests.notes.map(([id, text, other]) => ({
    id, text, scope: other ? { ...scope, tenant: other } : scope,
  }));
  const index = createRecall({ scope, source: { kind: "lexical", notes }, allow: () => true });
  for (const [query, limit, scores] of tests.cases) {
    const result = await index.search({ query, limit });
    expect(result.map(hit => [hit.id, hit.score]), query).toEqual(scores);
  }
});
