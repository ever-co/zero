/** 069 · private tools, grant checks, snapshot versions and atomic release. */
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { makeOutput, type GenOpts, type ToolDef } from "@ever-zero/core";
import { makeNativeRuntime, memorySessionStore } from "@ever-zero/runtime-native";
import { Workspace, type Entry, type Options, type WorkspaceStorage } from "../src/index.js";

const fixture = JSON.parse(readFileSync(new URL("../../../../docs/specs/069-agent-workspace/workspace-v1.json", import.meta.url), "utf8"));
const all = ["glob", "grep", "read_file", "write_file", "edit_file"] as const;
function workspace(options: Partial<Options> = {}) {
  return new Workspace({
    files: [], calls: 64, scope: "desk", authorize: () => true,
    signal: new AbortController().signal, tools: all, ...options,
  });
}
const create = { path: "draft.txt", text: "One" };
it("runs the shared request sequence and computes the exact review and snapshot versions", () => {
  const { scope, files, calls, review, final } = fixture;
  const work = workspace({ scope, files });
  for (const { request, expected } of calls) expect(work.call(request.name, request.input)).toEqual(expected);
  expect(work.review()).toEqual(review);
  expect(() => work.release([], review)).toThrow("conflict");
  expect(work.release(files, review)).toEqual(final);
  expect(() => work.release(files, review)).toThrow("closed");
});

it("limits calls, snapshots and complete search results without partial edits", () => {
  expect(() => workspace({ files: Array(129).fill(create) })).toThrow("limit");
  expect(() => workspace({ files: [create, create] })).toThrow("invalid");
  const files = Array.from({ length: 16 }, (_, i) => ({ path: "file" + i, text: "é".repeat(8192) }));
  const full = workspace({ files });
  expect(full.call("write_file", create)).toEqual({ error: "limit" });
  expect(full.call("grep", { query: "é" })).toEqual({ error: "limit" });
  expect(full.review().changes).toHaveLength(0);
  const work = workspace({ files: [{ ...create, text: "x\n".repeat(65) }], calls: 4 });
  expect(work.call("grep", { query: "x" })).toEqual({ error: "limit" });
  for (const text of ["x\0", "\ud800", "é".repeat(8193)]) {
    expect(work.call("write_file", { ...create, text })).toEqual({ error: "invalid" });
  }
  expect(work.call("read_file", { path: create.path })).toEqual({ error: "limit" });
  expect(work.review().changes).toEqual([]);
});

it("fences stale approvals, changed grants, other scopes and retained tools", () => {
  const abort = new AbortController();
  const turn = new AbortController();
  let active = true;
  const work = workspace({
    signal: abort.signal, tools: ["write_file"], calls: 3,
    authorize: (scope, op) => active && scope === "desk" && op !== "grep",
  });
  const retained = work.catalog(turn.signal);
  expect(retained.map(item => item.tool.name)).toEqual(["write_file"]);
  expect(work.call("grep", { query: "draft" })).toEqual({ error: "denied" });
  const before = work.review();
  expect(() => work.release([], workspace({ scope: "another" }).review())).toThrow("conflict");
  expect(retained[0]!.tool.execute!(create)).toHaveProperty("version");
  turn.abort();
  expect(retained[0]!.tool.execute!(create)).toEqual({ error: "closed" });
  expect(() => work.release([], before)).toThrow("conflict");
  const exact = work.review();
  active = false;
  expect(() => work.release([], exact)).toThrow("denied");
  expect(() => work.review()).toThrow("denied");
  active = true;
  abort.abort();
  expect(() => work.review()).toThrow("closed");
});

it.each(["ok", "load", "race", "ack", "revoke"])("publishes once under the original review with %s", async mode => {
  let allowed = true;
  const work = workspace({ authorize: () => allowed });
  work.call("write_file", create);
  const review = work.review();
  let saved: readonly Entry[] = [];
  const commit = vi.fn<WorkspaceStorage["compareExchange"]>(async (scope, expected, next) => {
    expect(scope).toBe("desk");
    if (mode === "race") saved = [{ ...create, text: "competing" }];
    if (JSON.stringify(saved) !== JSON.stringify(expected)) return false;
    saved = next;
    if (mode === "ack") throw new Error("private diagnostic");
    return true;
  });
  const storage: WorkspaceStorage = {
    async load() {
      if (mode === "load") throw new Error("private diagnostic");
      if (mode === "revoke") allowed = false;
      return saved;
    },
    compareExchange: commit,
  };
  if (mode === "ok") await work.publish(storage, review);
  else await expect(work.publish(storage, review)).rejects.toThrow(
    mode === "load" ? "storage" : mode === "race" ? "conflict" : mode === "ack" ? "indeterminate" : "denied");
  if (mode !== "load" && mode !== "revoke") await expect(work.publish(storage, review)).rejects.toThrow("closed");
  expect(commit).toHaveBeenCalledTimes(mode === "load" || mode === "revoke" ? 0 : 1);
  expect(saved[0]?.text).toBe(mode === "race" ? "competing" : ["ok", "ack"].includes(mode) ? "One" : undefined);
});

it("runs the authorized native catalog once, then lets the host review after the turn", async () => {
  let draft!: Workspace, retained!: ToolDef;
  const owner = { tenant: "city", application: "desk", principal: "reader" };
  const generate = vi.fn(async (_prompt: unknown, opts?: GenOpts) => {
    const tools = opts!.tools!;
    const found = await tools.catalog_search!.execute!({ query: "write_file" });
    expect(found).toMatchObject({ ok: true, data: [{ name: "workspace.write_file" }] });
    const answer = await tools.catalog_call!.execute!({ name: "workspace.write_file", input: create });
    expect(answer).toMatchObject({ ok: true, data: { version: expect.any(String) } });
    return makeOutput({
      plan: { type: "text", props: { text: "Review draft" } },
      schema: { "~standard": { version: 1, vendor: "fixture", validate: value => ({ value }) } },
    });
  });
  const runtime = makeNativeRuntime({ generate, async *stream() {} }, {
    store: memorySessionStore(), scope: () => owner,
    composition: {
      select(ctx) {
        draft = workspace({ scope: JSON.stringify([ctx.scope, ctx.turnId]), tools: ["write_file"] });
        const catalog = draft.catalog(ctx.signal);
        retained = catalog[0]!.tool;
        return { catalog };
      },
      authorize(ctx, grant) { return ctx.scope.principal === owner.principal && grant.name === "workspace.write_file"; },
    },
  });
  const session = await runtime.sessions.openSession({ kind: "in-process" });
  const request = { idempotencyKey: "create" };
  const reply = await session.conversation.send("Draft a note", request);
  expect(reply.status).toBe("completed");
  expect(await session.conversation.send("Draft a note", request)).toEqual(reply);
  expect(generate).toHaveBeenCalledTimes(1);
  expect(retained.execute!(create)).toEqual({ error: "closed" });
  const review = draft.review();
  expect(review.changes).toEqual([{ before: null, after: create.text, path: create.path }]);
  expect(draft.release([], review)).toEqual([create]);
});
