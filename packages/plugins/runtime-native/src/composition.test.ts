/** 063 FR-001–005. A catalog belongs to one admitted conversation turn. */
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

function launch(composition: NativeComposition, work: (tools: ToolSet, opts: GenOpts) => Promise<void>, approval = false) {
  const generate = vi.fn(async (_prompt: unknown, opts?: GenOpts) => {
    await work(opts!.tools!, opts!);
    return makeOutput({
      plan: { type: "text", props: { text: "done" } },
      schema: { "~standard": { version: 1, vendor: "test", validate: value => ({ value }) } },
    });
  });
  const runtime = makeNativeRuntime({ generate, async *stream() {} }, {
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
