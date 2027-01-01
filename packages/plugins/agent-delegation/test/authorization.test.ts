import { describe, expect, it, vi } from "vitest";
import type { AgentProvider, ToolSet } from "@ever-zero/core";
import {
  createDelegation, localExecutor, serviceExecutor,
  type ChildGrant, type DelegationExecutor, type DelegationScope,
} from "../src/index.js";
import { agent, ask, binding, fixture, output } from "./fixtures.js";

describe("root and child authority", () => {
  it("denies missing or incomplete authenticated roots", async () => {
    await expect(createDelegation(async () => undefined)).rejects.toMatchObject({ code: "unauthenticated" });
    await expect(createDelegation(async () => { throw new Error("sensitive"); }))
      .rejects.toMatchObject({ code: "unauthenticated" });
    const base = fixture(async () => output).host;
    await expect(fixture(async () => output, { root: { ...base.root, tenant: " " } }).open())
      .rejects.toMatchObject({ code: "unauthenticated" });
  });

  it("never derives authority from a prompt and denies unlisted agents and tools before admission", async () => {
    const execute = vi.fn<DelegationExecutor>(async () => output);
    const { host, open } = fixture(execute);
    const root = await open();
    for (const agent of ["unknown", "toString", "__proto__"]) {
      await expect(root.run({ ...ask, agent })).rejects.toMatchObject({ code: "grant" });
    }
    for (const tools of [["write"], ["read", "read"], ["missing"], ["constructor"]]) {
      await expect(root.run({ ...ask, tools })).rejects.toMatchObject({ code: "grant" });
    }
    expect(root.remaining()).toEqual({ steps: 6, cost: 18 });
    const forged = { ...ask, root: { principal: "admin" }, cost: 1, depth: 0 };
    await root.run(forged);
    const [call] = execute.mock.calls[0]!;
    expect(call.grant).toMatchObject({ root: host.root, cost: 6, depth: 1 });
    expect(call.grant.root).not.toBe(host.root);
    expect(Object.keys(call.options.tools)).toEqual([]);
  });

  it("narrows at each edge, checks each tool use, and revokes captured capabilities", async () => {
    let saved!: DelegationScope;
    let tools!: ToolSet;
    const executor = localExecutor((grant, children) => agent(async (_, options) => {
      if (grant.depth === 1) {
        saved = children;
        await expect(children.run({ ...ask, agent: "summarize", tools: ["write"] }))
          .rejects.toMatchObject({ code: "grant" });
        await children.run({ ...ask, agent: "summarize", tools: ["read"] });
      } else {
        tools = options!.tools!;
        await expect(children.run(ask)).rejects.toMatchObject({ code: "grant" });
        await expect(tools.read!.execute!("blocked")).rejects.toMatchObject({ code: "grant" });
        await expect(tools.read!.execute!("ok")).resolves.toBe("ok");
      }
      return output;
    }));
    const { open, execute, check } = fixture(executor);
    check.mockResolvedValueOnce({ allow: false });
    const root = await open();
    await root.run({ ...ask, tools: ["read"] });
    await expect(tools.read!.execute!("stale")).rejects.toMatchObject({ code: "cancelled" });
    await expect(saved.run(ask)).rejects.toMatchObject({ code: "cancelled" });
    expect(check).toHaveBeenCalledTimes(2);
    expect(check).toHaveBeenCalledWith({ kind: "tool", tool: "read" });
    expect(execute).toHaveBeenCalledOnce();
    expect(execute).toHaveBeenCalledWith("ok");
    expect(root.remaining()).toEqual({ steps: 2, cost: 6 });
  });
});

describe("interchangeable executors", () => {
  it.each(["local", "service"])("uses the same bounded request on %s and returns only a detached plan", async mode => {
    const generate = vi.fn<AgentProvider["generate"]>(async () => output);
    const checked: ChildGrant[] = [];
    const executor = mode === "local"
      ? localExecutor(grant => { checked.push(grant); return agent(generate); })
      : serviceExecutor({ requestFacet: () => agent(generate) }, async grant => {
          checked.push(grant);
          return binding(structuredClone(grant));
        });
    const root = await fixture(executor).open();
    const result = await root.run({ ...ask, tools: ["read"], steps: 1 });
    expect(checked[0]).toMatchObject({ cost: 3, depth: 1, tools: ["read"] });
    expect(generate).toHaveBeenCalledOnce();
    const [prompt, options] = generate.mock.calls[0]!;
    expect(prompt).toBe(ask.prompt);
    expect(Object.keys(options!.tools!)).toEqual(["read"]);
    expect(options!.stopWhen).toEqual({ kind: "stepCount", n: 1 });
    expect(options!.signal).toBeInstanceOf(AbortSignal);
    expect(result).toEqual(output.plan);
    expect(result.props).not.toBe(output.plan.props);
    expect(result).not.toHaveProperty("schema");
  });

  it.each(["privateSession", "gatedTools", "stepLimit", "costLimit", "deadline", "cancellation"])(
    "denies a service that cannot guarantee %s", async key => {
      const requestFacet = vi.fn(() => agent(async () => output));
      const root = await fixture(serviceExecutor({ requestFacet }, async grant => {
        const session = binding(grant);
        return { ...session, enforces: { ...session.enforces, [key]: false } };
      })).open();
      await expect(root.run(ask)).rejects.toMatchObject({ code: "incompatible" });
      expect(requestFacet).not.toHaveBeenCalled();
    },
  );

  it("rejects a service grant bound to the wrong tenant, invocation, tools or runtime", async () => {
    const requestFacet = vi.fn(() => agent(async () => output));
    for (const patch of [
      (g: ChildGrant) => binding({ ...g, root: { ...g.root, tenant: "other" } }),
      (g: ChildGrant) => binding({ ...g, childId: "replayed" }),
      (g: ChildGrant) => binding({ ...g, tools: ["write"] }),
      (g: ChildGrant) => ({ ...binding(g), handle: { kind: "in-process" as const } }),
    ]) {
      const root = await fixture(serviceExecutor({ requestFacet }, async grant => patch(grant))).open();
      await expect(root.run(ask)).rejects.toMatchObject({ code: "incompatible" });
    }
    expect(requestFacet).not.toHaveBeenCalled();
  });
});
