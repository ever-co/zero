import { afterEach, describe, expect, it, vi } from "vitest";
import type { Output } from "@ever-zero/core";
import {
  localExecutor, serviceExecutor, type ChildGrant, type DelegationExecutor, type ServiceBinding,
} from "../src/index.js";
import { agent, ask, binding, fixture, output } from "./fixtures.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(res => { resolve = res; });
  return { promise, resolve };
}

afterEach(() => { vi.useRealTimers(); });

describe("one root ledger", () => {
  it.each([{ steps: 3, cost: 100 }, { steps: 100, cost: 9 }])(
    "reserves before a concurrent sibling runs and does not refund cancelled work (%o)", async limits => {
      const stalled = deferred<Output>();
      const execute = vi.fn<DelegationExecutor>(() => stalled.promise);
      const root = await fixture(execute, limits).open();
      const one = root.start(ask);
      await expect(root.run(ask)).rejects.toMatchObject({ code: "budget" });
      expect(root.remaining()).toEqual({ steps: limits.steps - 2, cost: limits.cost - 6 });
      one.cancel();
      await expect(one.result).rejects.toMatchObject({ code: "cancelled" });
      await expect(root.run(ask)).rejects.toMatchObject({ code: "budget" });
      expect(execute).toHaveBeenCalledOnce();
      stalled.resolve(output);
    },
  );

  it("denies invalid step requests, overflows and depth escalation without spending", async () => {
    const execute: DelegationExecutor = async ({ children }) => {
      await expect(children.run(ask)).rejects.toMatchObject({ code: "depth" });
      return output;
    };
    const root = await fixture(execute, { maxDepth: 1 }).open();
    for (const steps of [0, -1, 1.5, 3, Infinity, NaN, Number.MAX_SAFE_INTEGER]) {
      await expect(root.run({ ...ask, steps })).rejects.toMatchObject({ code: "budget" });
    }
    await root.run(ask);
    expect(root.remaining()).toEqual({ steps: 4, cost: 12 });
    const large = await fixture(execute, {
      agents: { review: { executor: execute, maxSteps: 2, costPerStep: Number.MAX_SAFE_INTEGER, tools: [] } },
      cost: Number.MAX_SAFE_INTEGER,
    }).open();
    await expect(large.run(ask)).rejects.toMatchObject({ code: "budget" });
    expect(large.remaining().cost).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("keeps failed work charged and never exposes provider errors", async () => {
    const root = await fixture(async () => { throw new Error("sensitive provider details"); }).open();
    await expect(root.run(ask)).rejects.toMatchObject({ code: "execution", message: "Agent delegation failed (execution)." });
    expect(root.remaining()).toEqual({ steps: 4, cost: 12 });
  });
});

describe("lifetimes", () => {
  it("cancels a foreground branch and keeps its sibling alive", async () => {
    const stalled = deferred<Output>();
    const signals: AbortSignal[] = [];
    const root = await fixture(localExecutor(() => agent(async (_, options) => {
      signals.push(options!.signal!);
      return stalled.promise;
    }))).open();
    const caller = new AbortController();
    const first = root.run(ask, caller.signal);
    const second = root.start(ask);
    caller.abort();
    await expect(first).rejects.toMatchObject({ code: "cancelled" });
    expect(signals.map(s => s.aborted)).toEqual([true, false]);
    stalled.resolve(output);
    await expect(second.result).resolves.toEqual(output.plan);
    await expect(root.run(ask, caller.signal)).rejects.toMatchObject({ code: "cancelled" });
    expect(root.remaining()).toEqual({ steps: 2, cost: 6 });
  });

  it("cancels grandchildren at parent completion even if the executor never responds", async () => {
    const stalled = deferred<Output>();
    let pending!: Promise<unknown>;
    let signal!: AbortSignal;
    const root = await fixture(async ({ grant, children, options }) => {
      if (grant.depth === 2) {
        signal = options.signal;
        return stalled.promise;
      }
      pending = children.start(ask).result;
      return output;
    }).open();
    await root.run(ask);
    await expect(pending).rejects.toMatchObject({ code: "cancelled" });
    expect(signal.aborted).toBe(true);
    stalled.resolve(output);
  });

  it("revokes a tool while its policy check is pending", async () => {
    const decision = deferred<{ allow: boolean }>();
    const { open, execute } = fixture(async ({ options }) => {
      await options.tools.read!.execute!("do not execute");
      return output;
    }, { gate: { check: () => decision.promise } });
    const root = await open();
    const task = root.start({ ...ask, tools: ["read"] });
    root.cancel();
    decision.resolve({ allow: true });
    await expect(task.result).rejects.toMatchObject({ code: "cancelled" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("stops a late service handshake before opening the request facet", async () => {
    const pending = deferred<ServiceBinding>();
    const requestFacet = vi.fn(() => agent(async () => output));
    let accepted!: ChildGrant;
    const auth = new AbortController();
    const root = await fixture(serviceExecutor({ requestFacet }, grant => {
      accepted = grant;
      return pending.promise;
    }), { signal: auth.signal }).open();
    const task = root.start(ask);
    auth.abort();
    pending.resolve(binding(accepted));
    await expect(task.result).rejects.toMatchObject({ code: "cancelled" });
    await expect(root.run(ask)).rejects.toMatchObject({ code: "cancelled" });
    expect(requestFacet).not.toHaveBeenCalled();
  });

  it("does not deliver the prompt when a service handshake outruns timer delivery", async () => {
    vi.useFakeTimers();
    const requestFacet = vi.fn(() => agent(async () => output));
    const root = await fixture(serviceExecutor({ requestFacet }, async grant => {
      vi.setSystemTime(grant.deadline + 1);
      return binding(grant);
    })).open();
    await expect(root.run(ask)).rejects.toMatchObject({ code: "deadline" });
    expect(requestFacet).not.toHaveBeenCalled();
  });

  it("enforces the same absolute deadline across staggered children", async () => {
    vi.useFakeTimers();
    const stalled = deferred<Output>();
    const signals: AbortSignal[] = [];
    const root = await fixture(({ options }) => {
      signals.push(options.signal);
      return stalled.promise;
    }, { deadline: Date.now() + 100 }).open();
    const first = root.start(ask);
    await vi.advanceTimersByTimeAsync(80);
    const last = root.start(ask);
    await vi.advanceTimersByTimeAsync(20);
    for (const task of [first.result, last.result, root.run(ask)]) {
      await expect(task).rejects.toMatchObject({ code: "deadline" });
    }
    expect(signals.map(s => s.aborted)).toEqual([true, true]);
    stalled.resolve(output);
  });
});
