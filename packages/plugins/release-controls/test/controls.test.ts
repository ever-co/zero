/** 070 T001–T002. Shared decisions, deadlines and private SDK boundaries. */
import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { evaluateRelease, localValues, type Setting } from "../src/index.js";
import { openFeature } from "../src/openfeature.js";
import { vercelConfig, vercelFlags } from "../src/vercel.js";
import { createClient as flagsClient } from "@vercel/flags-core";
import { createClient as configClient } from "@vercel/global-config";

const { table, scope, cases } = JSON.parse(readFileSync(new URL(
  "../../../../docs/specs/070-release-controls/decisions.json", import.meta.url), "utf8")) as {
    table: Setting[]; scope: {application: string; tenant: string; environment: string; targetingKey: string};
    cases: {name: string; values: Record<string, unknown>; expected: Record<string, unknown>}[];
  };
describe("request snapshot", () => {
  for (const { name, values, expected } of cases) it(name, async () => {
    const source = name === "unavailable" ? { read() { throw new Error(scope.targetingKey); } } : localValues(values);
    const result = await evaluateRelease(table, scope, { flags: source, config: source },
      { signal: name === "cancelled" ? AbortSignal.abort() : undefined });
    expect(result).toEqual(expected);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.rounds)).toBe(true);
    expect(JSON.stringify(result)).not.toContain(scope.targetingKey);
  });

  it("admits the whole table before a read", async () => {
    const read = vi.fn();
    for (const d of [table[0], { ...table[0], key: "not safe" },
      { ...table[1], key: "other", variants: ["classic", "classic"] },
      { ...table[2], key: "other", min: 5 }, { ...table[2], key: "other", max: 1e17 }]) {
      await expect(evaluateRelease([...table, d as Setting], scope, {flags: {read}})).rejects.toThrow();
    }
    expect(read).not.toHaveBeenCalled();
  });

  it("bounds unresponsive work and cancels remaining reads", async () => {
    const read = vi.fn(() => new Promise<never>(() => {}));
    const result = await evaluateRelease(table, scope, { flags: { read }, config: { read } }, { timeoutMs: 20 });
    expect(read).toHaveBeenCalledTimes(1);
    expect(result).toEqual(cases.find(c => c.name === "cancelled")!.expected);
  });

  it("copies only release context, freezes a plan and never retries a missing source", async () => {
    const definitions = structuredClone(table);
    const context = { ...scope, headers: "private" };
    const result = await evaluateRelease(definitions, context, { flags: {
      read(_, received) {
        expect(received).toEqual(scope);
        definitions.length = 0;
        return true;
      },
    } });
    expect(result.delegate?.value).toBe(true);
    expect(result.layout?.reason).toBe("unavailable");
  });

  it("maps OpenFeature evaluation errors even when the SDK returns its default", async () => {
    const source = openFeature({
      async getBooleanDetails() { return {value:true, errorCode:"FLAG_NOT_FOUND"}; },
      async getNumberDetails() { return {value:3, reason:"ERROR"}; },
      async getStringDetails() { return {value:"compact", errorCode:"TYPE_MISMATCH"}; },
    });
    expect(await evaluateRelease(table, scope, { config:source, flags:source })).toEqual({
      delegate:{value:false,reason:"missing"}, layout:{value:"classic",reason:"invalid"},
      rounds:{value:2,reason:"unavailable"},
    });
  });
});

it("resolves an offline Flags datafile and Global Config over a test transport", async () => {
  const transport = vi.fn(async (url: string | URL | Request) => {
    const path = new URL(url instanceof Request ? url.url : url).pathname;
    return Response.json(path.endsWith("/layout") ? "compact" : 4);
  });
  vi.stubGlobal("fetch", transport);
  const flags = flagsClient({ stream:false, polling:false, fetch: async () => { throw new Error("offline"); },
    datafile: { projectId:"prj_test", environment:"test", definitions:{
      delegate:{ variants:[false,true], environments:{test:1} },
    } },
  });
  try {
    const config = configClient("https://edge-config.vercel.com/ecfg_example?token=local", {
      staleIfError:false, disableDevelopmentCache:true,
    });
    const sources = { config: vercelConfig(config), flags: vercelFlags(flags) };
    const result = await evaluateRelease(table, scope, sources);
    expect(result).toEqual(cases[0]!.expected);
    expect(transport).toHaveBeenCalledTimes(2);
    transport.mockRejectedValue(new Error(scope.targetingKey));
    const missing = await evaluateRelease([{kind:"boolean", key:"absent", source:"flags", fallback:false}, table[1]!], scope, sources);
    expect(missing.absent?.reason).toBe("missing");
    expect(missing.layout?.reason).toBe("unavailable");
  } finally {
    vi.unstubAllGlobals();
    await flags.shutdown();
  }
});
