/** 063 FR-001–005. A catalog belongs to one admitted conversation turn. */
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { sqliteRecords } from "./records.js";
import { createSelectionCache } from "./selection.js";
import { mountToolExtensions, toolMountPrefix, type ToolMount, type MountedToolContext } from "./mounts.js";
import { describe, expect, it, vi } from "vitest";
import { makeOutput, type GenOpts, type ToolSet } from "@ever-zero/core";
import {
  makeNativeRuntime, memorySessionStore, type NativeComposition, type CatalogEntry,
} from "./index.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

const owner = { tenant: "workspace", principal: "owner", application: "demo" };
const handle = { kind: "in-process" } as const;
const topic = { query: "lookup" };
const invocation = { name: "public.lookup", input: { code: 11 } };
function entry(namespace: string, execute: (value: unknown) => unknown): CatalogEntry {
  return {
    namespace, usage: "Supply a code",
    tool: {
      name: "lookup", source: "wired", execute,
      inputSchema: { "~standard": {
        vendor: "fixture", version: 1, validate: async value =>
          (value as { code?: number }).code === 11
            ? { value: { code: 11 } } : { issues: [{ message: "private schema" }] },
      } },
    },
  };
}

function launch(composition: NativeComposition, work: (tools: ToolSet, opts: GenOpts) => Promise<void>, approval = false, stepAware = false) {
  const generate = vi.fn(async (_prompt: unknown, opts?: GenOpts) => {
    await work(opts!.tools!, opts!);
    return makeOutput({
      plan: { type: "text", props: { text: "done" } },
      schema: { "~standard": { version: 1, vendor: "test", validate: value => ({ value }) } },
    });
  });
  const runtime = makeNativeRuntime({ ...(stepAware && { modelSteps: true as const }), generate, async *stream() {} }, {
    scope: () => owner, store: memorySessionStore(), composition,
    ...(approval && { interactions: {
      id: "v1", ttlMs: 30000,
      request: () => ({ kind: "approval" as const, prompt: "Admit?" }), validate: () => true,
    } }),
  });
  return { generate, sessions: runtime.sessions };
}

describe("private turn composition", () => {
  it("binds discovery, arguments, revocation and diagnostics to a single turn after approval", async () => {
    let granted = true;
    const run = vi.fn(() => "private-result");
    const observed: unknown[] = [];
    const select = vi.fn(() => ({ catalog: [entry("public", run), entry("hidden", run)] }));
    const authorize = vi.fn<NativeComposition["authorize"]>(async (_ctx, grant) => {
      if (grant.kind === "invoke") {
        // Mutations in host policy evaluation must not change the validated input.
        (grant.input as { code: number }).code = 17;
      }
      return grant.name === "public.lookup" && granted;
    });
    let tools!: ToolSet;
    const { sessions, generate } = launch({
      select, authorize, maxSteps: 4,
      observe: event => {
        observed.push(event);
        if (event.operation === "selection") throw new Error("observer broke");
        return Promise.reject(new Error("delayed diagnostic"));
      },
    }, async (available, opts) => {
      tools = available;
      expect(opts.stopWhen).toEqual({ kind: "stepCount", n: 4 });
      const invoke = tools.catalog_call!.execute!;
      expect(await invoke(invocation)).toMatchObject({ ok: false });
      const visible = await tools.catalog_search!.execute!(topic);
      expect(visible).toMatchObject({ ok: true, data: [{ name: "public.lookup" }] });
      expect(JSON.stringify(visible)).not.toContain("hidden");
      expect(await invoke({ ...invocation, name: "hidden.lookup" })).toMatchObject({ ok: false });
      expect(await invoke({ ...invocation, input: { code: -1 } })).toMatchObject({ ok: false });
      expect(await invoke(invocation)).toEqual({ ok: true, data: "private-result" });
      granted = false;
      expect(await invoke(invocation)).toMatchObject({ ok: false });
    }, true);
    const { conversation } = await sessions.openSession(handle);
    const key = { idempotencyKey: "one" };
    const pause = await conversation.send("secret message", key);
    expect(select).not.toHaveBeenCalled();
    const result = await conversation.respond([{ interactionId: pause.interactions[0]!.id, optionId: "approve" }]);
    expect(result.status).toBe("completed");
    expect(await conversation.send("secret message", key)).toEqual(result);
    expect(select).toHaveBeenCalledTimes(1);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledExactlyOnceWith({ code: 11 });
    expect(observed.length).toBeGreaterThan(0);
    for (const event of observed) {
      expect(Object.isFrozen(event)).toBe(true);
      expect(Object.keys(event!)).toEqual(["operation", "outcome"]);
    }
    granted = true;
    expect(await tools.catalog_call!.execute!(invocation)).toMatchObject({ ok: false });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("rejects collisions and failed selectors without starting inference", async () => {
    const item = entry("public", () => "unused");
    for (const select of [
      () => ({ catalog: [item, item] }),
      () => ({ catalog: [{ ...item, namespace: "untrusted.prefix" }] }),
      () => { throw new Error("private diagnostic"); },
    ]) {
      const { sessions, generate } = launch({ select, authorize: () => true }, async () => {});
      const { conversation } = await sessions.openSession(handle);
      const result = await conversation.send("Read");
      expect(result.status).toBe("failed");
      expect(generate).not.toHaveBeenCalled();
      expect(JSON.stringify(result)).not.toContain("private");
    }
  });

  it("bounds overlapping calls and rejects oversized results", async () => {
    const execute = vi.fn(() => "x".repeat(16500));
    const { sessions } = launch({
      maxOperations: 2, select: () => ({ catalog: [entry("public", execute)] }), authorize: () => true,
    }, async tools => {
      await tools.catalog_search!.execute!(topic);
      const invoke = tools.catalog_call!.execute!;
      const replies = await Promise.all([invoke(invocation), invoke(invocation)]);
      expect(replies).toEqual(Array(2).fill({ ok: false, error: "Tool unavailable" }));
    });
    const { conversation } = await sessions.openSession(handle);
    expect((await conversation.send("read")).status).toBe("completed");
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("prevents a late authorization from invoking a tool after cancellation", async () => {
    const execute = vi.fn();
    const waiting = deferred<void>();
    const gate = deferred<boolean>();
    const finished = deferred<unknown>();
    const { sessions } = launch({
      select: () => ({ catalog: [entry("public", execute)] }),
      authorize(_ctx, grant) {
        if (grant.kind === "discover") return true;
        waiting.resolve();
        return gate.promise;
      },
    }, async tools => {
      await tools.catalog_search!.execute!(topic);
      finished.resolve(await tools.catalog_call!.execute!(invocation));
    });
    const { conversation } = await sessions.openSession(handle);
    const result = conversation.send("read");
    await waiting.promise;
    await conversation.cancel(conversation.transcript().activeTurnId!);
    gate.resolve(true);
    expect(await finished.promise).toMatchObject({ ok: false });
    expect((await result).status).toBe("cancelled");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("private model step selection", () => {
  const metrics = (step: number) => ({ step, toolSteps: step, contextBytes: 123 });

  it("fails closed before sending private input to an unsupported provider", async () => {
    const select = vi.fn(() => ({}));
    const { sessions, generate } = launch({
      select, authorize: () => true, planStep: () => ({ namespaces: [] }),
    }, async () => {});
    const { conversation } = await sessions.openSession(handle);
    expect((await conversation.send("private")).status).toBe("failed");
    expect(generate).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
  });

  it("requires rediscovery after revocation, re-entry and trimming", async () => {
    const execute = vi.fn(() => "approved");
    const { sessions } = launch({
      select: () => ({ catalog: [entry("public", execute)] }),
      planStep: (_ctx, { step }) => ({
        namespaces: step === 1 ? [] : ["public"], ...(step === 3 && { keepToolSteps: 1 }),
      }),
      authorize: () => true,
    }, async (tools, { planStep }) => {
      const search = () => tools.catalog_search!.execute!(topic);
      const call = () => tools.catalog_call!.execute!(invocation);
      const denied = async () => expect(await call()).toMatchObject({ ok: false });
      await denied();
      await planStep!(metrics(0));
      await search();
      expect(await call()).toEqual({ ok: true, data: "approved" });
      await planStep!(metrics(1));
      expect(await search()).toEqual({ ok: true, data: [] });
      await denied();
      await planStep!(metrics(2));
      await denied();
      await search();
      await planStep!(metrics(3));
      await denied();
      await search();
      expect(await call()).toMatchObject({ ok: true });
    }, false, true);
    const { conversation } = await sessions.openSession(handle);
    expect((await conversation.send("read")).status).toBe("completed");
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it("refuses a pending tool check when a new decision starts", async () => {
    const execute = vi.fn();
    const waiting = deferred<void>();
    const gate = deferred<boolean>();
    const { sessions } = launch({
      select: () => ({ catalog: [entry("public", execute)] }),
      planStep: () => ({ namespaces: ["public"] }),
      authorize: (_ctx, grant) => {
        if (grant.kind === "discover") return true;
        waiting.resolve();
        return gate.promise;
      },
    }, async (tools, { planStep }) => {
      await planStep!(metrics(0));
      await tools.catalog_search!.execute!(topic);
      const old = tools.catalog_call!.execute!(invocation);
      await waiting.promise;
      await planStep!(metrics(1));
      gate.resolve(true);
      expect(await old).toMatchObject({ ok: false });
    }, false, true);
    const { conversation } = await sessions.openSession(handle);
    expect((await conversation.send("read")).status).toBe("completed");
    expect(execute).not.toHaveBeenCalled();
  });

  it("stops a failed selection, an unknown grant, excessive steps and budget widening", async () => {
    for (const planStep of [
      () => ({ namespaces: ["missing"] }),
      () => ({ namespaces: [], skills: ["unknown"] }),
      () => ({ namespaces: [], maxTokens: 2049 }),
      () => ({ namespaces: [], keepToolSteps: -1 }),
      () => { throw new Error("host secret"); },
      () => ({ namespaces: [] }),
    ]) {
      const { sessions } = launch({
        select: () => ({}), maxSteps: 1, authorize: () => true, planStep,
      }, async (_tools, opts) => {
        await opts.planStep!(metrics(0));
        await opts.planStep!(metrics(1));
      }, false, true);
      const { conversation } = await sessions.openSession(handle);
      const reply = await conversation.send("private");
      expect(reply.status).toBe("failed");
      expect(JSON.stringify(reply)).not.toContain("host secret");
    }
  });

  it("retains complete UTF-8 exchanges up to the byte ceiling and preserves receipts", async () => {
    const prompts: string[] = [];
    const size = Buffer.byteLength(JSON.stringify([{ user: "世界", assistant: "done" }]));
    for (const maxHistoryBytes of [size, size - 1]) {
      const host = makeNativeRuntime({
        async generate(prompt) {
          prompts.push(JSON.stringify(prompt));
          return makeOutput({
            plan: { type: "text", props: { text: "done" } },
            schema: { "~standard": { version: 1, vendor: "test", validate: value => ({ value }) } },
          });
        },
        async *stream() {},
      }, { store: memorySessionStore(), scope: () => owner, limits: { maxHistoryBytes } });
      const { conversation } = await host.sessions.openSession(handle);
      const key = { idempotencyKey: "original" };
      const first = await conversation.send("earlier", key);
      await conversation.send("世界");
      await conversation.send("latest");
      expect(prompts.at(-1)).toContain("latest");
      expect(prompts.at(-1)).not.toContain("earlier");
      expect(prompts.at(-1)!.includes("世界")).toBe(maxHistoryBytes === size);
      expect(await conversation.send("earlier", key)).toEqual(first);
      expect(conversation.transcript().turns).toHaveLength(3);
    }
    expect(prompts).toHaveLength(6);
  });
});

it("corrects a catalog command without discovering any entries or refunding the operation", async () => {
  const authorize = vi.fn(() => true);
  const lookup = vi.fn();
  const { sessions } = launch({
    select: () => ({ catalog: [entry("catalog_call", lookup)] }),
    authorize, maxOperations: 5,
  }, async tools => {
    const search = (query: string) => tools.catalog_search!.execute!({ query });
    for (const query of ["catalog_search", "  CATALOG_CALL private-query", "catalog_search lookup"]) {
      const result = await search(query);
      expect(result).toMatchObject({ ok:false, code:"catalog_command" });
      expect(JSON.stringify(result)).not.toContain("private-query");
    }
    expect(authorize).not.toHaveBeenCalled();
    const name = "catalog_call.lookup";
    expect(await tools.catalog_call!.execute!({name,input:{code:11}})).toMatchObject({ok:false});
    expect(await search(name)).toMatchObject({ok:true,data:[{name}]});
    expect(await search("lookup")).toEqual({ok:false,error:"Tool unavailable"});
    expect(authorize).toHaveBeenCalledTimes(1);
    expect(lookup).not.toHaveBeenCalled();
  });
  const session = await sessions.openSession(handle);
  expect((await session.conversation.send("catalog")).status).toBe("completed");
});

function named(id: string, description: string, execute: () => unknown): CatalogEntry {
  const [namespace, name] = id.split(".");
  const base = entry(namespace!, execute);
  return { ...base, tool: { ...base.tool, name: name!, description } };
}

it("ranks only authorized entries and isolates explicit namespaces", async () => {
  const cases: {
    entries: [string, string][];
    denied: string[];
    queries: [string, number | null, string[] | string][];
  } = JSON.parse(readFileSync(new URL("../../../../docs/specs/063-turn-composition/catalog-v1.json", import.meta.url), "utf8"));
  const seen: string[] = [];
  const { sessions } = launch({
    maxOperations: 32,
    select: () => ({ catalog: cases.entries.map(([id, description]) => named(id, description, () => "ok")) }),
    authorize(_ctx, grant) { seen.push(grant.name); return !cases.denied.includes(grant.name); },
  }, async tools => {
    for (const [query, limit, expected] of cases.queries) {
      seen.length = 0;
      const result = await tools.catalog_search!.execute!({ query, ...(limit === null ? {} : { limit }) }) as {
        ok: boolean; data?: { name: string }[]; code?: string;
      };
      expect(result.ok, query).toBe(Array.isArray(expected));
      expect(result.data?.map(hit => hit.name) ?? result.code ?? "unavailable", query).toEqual(expected);
      if (query.startsWith("atlas.")) expect(seen.every(name => name.startsWith("atlas."))).toBe(true);
    }
  });
  const conversation = (await sessions.openSession(handle)).conversation;
  expect((await conversation.send("Lookup")).status).toBe("completed");
});

it("withholds even an authorized name unless it fits in the search response", async () => {
  const run = vi.fn(() => "ok");
  const { sessions } = launch({
    select: () => ({ catalog: Array.from({ length: 40 }, (_, i) =>
      named("atlas.entry" + i, "界".repeat(384), run)) }),
    authorize: () => true,
  }, async tools => {
    const result = await tools.catalog_search!.execute!({ query: "atlas", limit: 50 }) as {
      data: { name: string }[];
    };
    expect(result.data).toHaveLength(13);
    const call = (name: string) => tools.catalog_call!.execute!({ name, input: { code: 11 } });
    expect(await call("atlas.entry13")).toMatchObject({ ok: false });
    expect(await call("atlas.entry12")).toMatchObject({ ok: true });
    expect(run).toHaveBeenCalledTimes(1);
  });
  expect((await (await sessions.openSession(handle)).conversation.send("lookup")).status).toBe("completed");
});

it("reuses inventory across turns while callbacks and authorization stay live", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    const cache = createSelectionCache(sqliteRecords(db, "guest"), "test");
    const lookup = vi.fn(() => ["public.lookup"]);
    const executed = vi.fn();
    let turn = 0;
    const { sessions } = launch({
      async select(ctx) {
        const generation = ++turn;
        const tools = [entry("public", () => { executed(generation); return generation; }), entry("other", executed)];
        return { catalog: await cache.catalog(ctx, { name: "desk", revision: "1", lifetime: "session" }, tools, lookup) };
      },
      authorize(_ctx, grant) { return grant.kind === "discover" ? turn !== 4 : turn <= 2; },
    }, async tools => {
      const hits = await tools.catalog_search!.execute!(topic);
      expect(hits).toMatchObject({ ok: true, data: turn === 4 ? [] : [{ name: "public.lookup" }] });
      const result = await tools.catalog_call!.execute!(invocation);
      if (turn <= 2) expect(result).toEqual({ ok: true, data: turn });
      else expect(result).toMatchObject({ ok: false });
    });
    const { conversation } = await sessions.openSession(handle);
    for (const key of ["a","b","c","d"]) {
      expect((await conversation.send("lookup", { idempotencyKey: key })).status).toBe("completed");
    }
    expect(lookup).toHaveBeenCalledOnce();
    expect(executed.mock.calls).toEqual([[1], [2]]);
  } finally { db.close(); }
});

describe("reviewed extension mounts", () => {
  const base: NativeComposition = { select: () => ({}), authorize: () => true };
  const id = { name: "public", extension: "books", revision: "v1" };
  const tool = (read: () => unknown) => {
    const { tool, usage } = entry("ignored", read);
    return { tool, usage };
  };
  const mount: ToolMount = { ...id, enabled: () => true, load: () => [tool(() => "one")] };
  const ctx = { scope: owner, sessionId: "s", turnId: "t", signal: new AbortController().signal, message: "private" };

  it("uses distinct instances without leaking conversation data and checks the active step", async () => {
    const loads = vi.fn((instance: MountedToolContext) => [tool(() => instance.name)]);
    const composition = mountToolExtensions({
      ...base, maxOperations: 8,
      planStep: (_, step) => ({ namespaces: step.step === 0 ? ["public", "staff"] : ["public"] }),
    }, [{ ...mount, load: loads }, { ...mount, name: "staff", load: loads }]);
    const { sessions, generate } = launch(composition, async (tools, opts) => {
      const call = tools.catalog_call!.execute!;
      const staff = { ...invocation, name: "staff.lookup" };
      await opts.planStep!({ step: 0, toolSteps: 0, contextBytes: 123 });
      expect(await call(staff)).toMatchObject({ ok: false });
      expect(await tools.catalog_search!.execute!(topic)).toMatchObject({
        data: [{ name: "public.lookup" }, { name: "staff.lookup" }],
      });
      expect(await call(staff)).toEqual({ ok: true, data: "staff" });
      await opts.planStep!({ step: 1, toolSteps: 1, contextBytes: 123 });
      expect(await call(staff)).toMatchObject({ ok: false });
      expect(await call(invocation)).toEqual({ ok: true, data: "public" });
    }, false, true);
    const { conversation } = await sessions.openSession(handle);
    const key = { idempotencyKey: "first" };
    const result = await conversation.send("Lookup", key);
    expect(result.status).toBe("completed");
    expect(await conversation.send("Lookup", key)).toEqual(result);
    expect(generate).toHaveBeenCalledOnce();
    expect(loads).toHaveBeenCalledTimes(2);
    const instances = loads.mock.calls.map(([instance]) => instance);
    expect(new Set(instances.map(i => i.statePrefix)).size).toBe(2);
    expect(Object.keys(instances[0]!).sort()).toEqual(["extension", "name", "revision", "signal", "statePrefix"]);
    expect(instances.every(i => Object.isFrozen(i) && i.signal.aborted)).toBe(true);
  });

  it.each(["approval", "execution"])("withholds late results on revocation during %s", async phase => {
    let allowed = true;
    const execute = vi.fn(() => { allowed = false; return "private result"; });
    const composition = mountToolExtensions({
      ...base,
      async authorize(_, grant) {
        if (grant.kind === "invoke") {
          expect(grant.input).toEqual({ code: 11 });
          if (phase === "approval") allowed = false;
        }
        return true;
      },
    }, [{ ...mount, enabled: () => allowed, load: () => [tool(execute)] }]);
    const { sessions } = launch(composition, async tools => {
      expect(await tools.catalog_search!.execute!(topic)).toMatchObject({ data: [{ name: "public.lookup" }] });
      expect(await tools.catalog_call!.execute!(invocation)).toEqual({ ok: false, error: "Tool unavailable" });
      expect(await tools.catalog_search!.execute!(topic)).toEqual({ ok: true, data: [] });
    });
    const { conversation } = await sessions.openSession(handle);
    expect((await conversation.send("Lookup")).status).toBe("completed");
    expect(execute).toHaveBeenCalledTimes(phase === "approval" ? 0 : 1);
  });

  it("does not load hidden mounts and discards a late selection", async () => {
    const hidden = vi.fn(() => []);
    let active = true;
    const policy = mountToolExtensions(base, [
      { ...mount, enabled: () => active, load: () => { active = false; return [tool(() => "private")]; } },
      { ...mount, name: "hidden", enabled: () => false, load: hidden },
    ]);
    expect(await policy.select(ctx)).toEqual({ catalog: [] });
    expect(hidden).not.toHaveBeenCalled();
  });

  it("reserves each namespace and rejects a qualified or duplicated local declaration", async () => {
    for (const invalid of [{ name: "a.b" }, { name: "" }, { revision: "" }, { extension: "Bad" },
      { revision: "x".repeat(65) }]) {
      expect(() => mountToolExtensions(base, [{ ...mount, ...invalid }])).toThrow();
    }
    expect(() => mountToolExtensions(base, [mount, mount])).toThrow();
    const collision = { ...base, select: () => ({ catalog: [entry("public", () => "unused")] }) };
    await expect(mountToolExtensions(collision, [{ ...mount, enabled: () => false }]).select(ctx)).rejects.toThrow();
    const item = tool(() => "unused");
    for (const tools of [[item, item], [{ ...item, tool: { ...item.tool, name: "other.read" } }]]) {
      await expect(mountToolExtensions(base, [{ ...mount, load: () => tools }]).select(ctx)).rejects.toThrow();
    }
  });

  it("separates state by scope, session, extension, revision and mount", () => {
    const prefix = toolMountPrefix(ctx, id);
    expect(prefix).toMatch(/^extension:v1:[0-9a-f]{64}:$/);
    for (const field of ["tenant", "application", "principal"]) {
      expect(toolMountPrefix({ ...ctx, scope: { ...owner, [field]: "other" } }, id)).not.toBe(prefix);
    }
    expect(toolMountPrefix({ ...ctx, sessionId: "other" }, id)).not.toBe(prefix);
    for (const field of ["extension", "name", "revision"]) {
      expect(toolMountPrefix(ctx, { ...id, [field]: "other" })).not.toBe(prefix);
    }
  });
});
