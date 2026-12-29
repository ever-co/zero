/** 055 durable contract, namespaced channel and ownership boundary. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { bootFromPlugins } from "@ever-zero/kernel";
import {
  DurableNotProvisionedError, UnsupportedDurableJobKindError,
  type DurableJobSpec, type DurableMessage,
} from "@ever-zero/core";
import {
  WORKFLOW_INPUT, WORKFLOW_OUTPUT, createWorkflowDurableProvider, createWorkflowRunnerPlugin,
  workflowHandle,
} from "../src/index.js";

const job: DurableJobSpec = { kind: "task", ref: "job:5", payload: { sessionId: "s1" } };
const entry = async (_spec: DurableJobSpec) => {};
const progress: DurableMessage = { kind: "event", name: "progress", data: { step: 1 } };

function harness() {
  let state = "running";
  let push!: ReadableStreamDefaultController<unknown>;
  const cancelRead = vi.fn();
  const stream = new ReadableStream({ start(c) { push = c; }, cancel: cancelRead });
  const getTailIndex = vi.fn(async () => -1);
  const output = Object.assign(stream, { getTailIndex });
  const write = vi.fn(async (_frame: DurableMessage) => {});
  const closeInput = vi.fn();
  const input = new WritableStream<DurableMessage>({ write, close: closeInput });
  const run = {
    runId: "run1",
    get status() { return Promise.resolve(state); },
    cancel: vi.fn(async () => { state = "cancelled"; }),
    getReadable: vi.fn(() => output),
    getWritable: vi.fn(() => input),
  };
  const api = { start: vi.fn(async () => run), getRun: vi.fn(() => run) };
  const onTransportError = vi.fn();
  const options = { entry, api, channel: { pollMs: 100, onTransportError } };
  const provider = createWorkflowDurableProvider(options);
  return {
    api, run, options, provider, getTailIndex, push, write, closeInput, cancelRead, onTransportError,
    setState(next: string) { state = next; },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("workflow provider", () => {
  it("binds by token at a real kernel boot and keeps the configured entry outside the data", async () => {
    const { api, options } = harness();
    const runtime = await bootFromPlugins({
      root: "/virtual/project", env: { NODE_ENV: "test" }, mode: "dev",
      selection: { providers: { runner: "workflow" }, extensions: [] },
    }, [createWorkflowRunnerPlugin(options)]);
    expect(runtime.durable!.source).toBe("plugin");
    const result = await runtime.durable!.start(job);
    expect(api.start).toHaveBeenCalledWith(entry, [job]);
    expect(result).toEqual({ id: "run1", state: "starting", ready: false, runner: "workflow" });
    expect((await runtime.durable!.status("run1")).ready).toBe(true);
    await expect(runtime.durable!.start({ ...job, kind: "console" })).rejects.toBeInstanceOf(UnsupportedDurableJobKindError);
    expect(api.start).toHaveBeenCalledOnce();
  });

  it("requires a reviewed host entry and an explicit, provisioned world", async () => {
    await expect(createWorkflowDurableProvider().start(job)).rejects.toBeInstanceOf(DurableNotProvisionedError);
    const provider = createWorkflowDurableProvider({ entry });
    vi.stubEnv("WORKFLOW_TARGET_WORLD", "./untrusted-module.ts");
    await expect(provider.start(job)).rejects.toBeInstanceOf(DurableNotProvisionedError);
    vi.stubEnv("WORKFLOW_TARGET_WORLD", "@workflow/world-postgres");
    vi.stubEnv("WORKFLOW_POSTGRES_URL", " ");
    await expect(provider.start(job)).rejects.toThrow(/WORKFLOW_POSTGRES_URL/);
    vi.stubEnv("WORKFLOW_TARGET_WORLD", "vercel");
    vi.stubEnv("VERCEL_DEPLOYMENT_ID", "");
    await expect(provider.start(job)).rejects.toThrow(/VERCEL_DEPLOYMENT_ID/);
  });

  it("can resume across workers only with an explicit run grant", async () => {
    const { api, options, provider } = harness();
    await expect(provider.status("run1")).rejects.toThrow(/grant/);
    await expect(provider.end("run1", "closed")).rejects.toThrow(/grant/);
    expect(api.getRun).not.toHaveBeenCalled();
    const authorized = createWorkflowDurableProvider({
      ...options, canAccess: (id, op) => id === "run1" && op === "status",
    });
    expect((await authorized.status("run1")).state).toBe("running");
    await expect(authorized.attach("run1")).rejects.toThrow(/grant/);
    await expect(authorized.status("foreign")).rejects.toThrow(/grant/);
    expect(api.getRun).toHaveBeenCalledOnce();
  });

  it("maps real states and prevents premature or stale attachments", async () => {
    const { provider, setState } = harness();
    await provider.start({ ...job, kind: "rebake" });
    for (const [status, reason] of [["cancelled", "closed"], ["failed", "crashed"], ["completed", "completed"]]) {
      setState(status!);
      expect(await provider.status("run1")).toMatchObject({ state: "ended", ready: false, endedReason: reason });
      await expect(provider.attach("run1")).rejects.toThrow(/ready/);
    }
    expect(workflowHandle("run1", "unknown")).toMatchObject({ state: "starting", ready: false });
    setState("pending");
    await expect(provider.attach("run1")).rejects.toThrow(/ready/);
  });

  it("recognizes a natural completion racing cancellation, and propagates other failures", async () => {
    const { provider, run, setState } = harness();
    await provider.start(job);
    run.cancel.mockRejectedValueOnce(new Error("network"));
    await expect(provider.end("run1", "closed")).rejects.toThrow("network");
    run.cancel.mockImplementationOnce(async () => {
      setState("completed");
      throw new Error("already completed");
    });
    await provider.end("run1", "closed");
    expect((await provider.status("run1")).endedReason).toBe("completed");
  });

  it("coalesces duplicate ends and never calls cancel on an ended run", async () => {
    const { provider, run } = harness();
    await provider.start(job);
    await Promise.all([provider.end("run1", "closed"), provider.end("run1", "closed")]);
    await provider.end("run1", "crashed");
    expect(run.cancel).toHaveBeenCalledOnce();
    expect((await provider.status("run1")).endedReason).toBe("closed");
  });
});

describe("duplex channel", () => {
  it("uses separate input/output namespaces, resumes at the requested index and drains the tail", async () => {
    vi.useFakeTimers();
    const { provider, run, write, push, setState, getTailIndex, cancelRead, closeInput } = harness();
    await provider.start(job);
    const channel = await provider.attach("run1", 3);
    const onMessage = vi.fn();
    const onClose = vi.fn();
    channel.onMessage(onMessage);
    channel.onClose(onClose);
    const bytes = { kind: "bytes", data: Uint8Array.of(42) } as const;
    await Promise.all([channel.sendAsync(bytes), channel.sendAsync(progress)]);
    expect(run.getWritable).toHaveBeenCalledWith({ namespace: WORKFLOW_INPUT });
    expect(run.getReadable).toHaveBeenCalledWith({ namespace: WORKFLOW_OUTPUT, startIndex: 3 });
    expect(write.mock.calls.map(([message]) => message)).toEqual([bytes, progress]);
    expect(closeInput).not.toHaveBeenCalled();
    getTailIndex.mockResolvedValue(3);
    setState("completed");
    await vi.advanceTimersByTimeAsync(100);
    expect(onClose).not.toHaveBeenCalled();
    push.enqueue(progress);
    await vi.advanceTimersByTimeAsync(100);
    expect(onMessage).toHaveBeenCalledWith(progress);
    expect(channel.cursor).toBe(4);
    expect(onClose).toHaveBeenCalledWith("completed");
    expect(cancelRead).toHaveBeenCalledOnce();
    channel.dispose();
    expect(onClose).toHaveBeenCalledOnce();
    const late = vi.fn();
    channel.onClose(late);
    expect(late).toHaveBeenCalledWith("completed");
  });

  it("a detach does not end the workflow or accept more writes", async () => {
    const { provider, run, write } = harness();
    await provider.start(job);
    const channel = await provider.attach("run1");
    channel.dispose();
    channel.send(progress);
    await expect(channel.sendAsync(progress)).rejects.toThrow(/closed/);
    expect(write).not.toHaveBeenCalled();
    expect(run.cancel).not.toHaveBeenCalled();
  });

  it("reports failed fire-and-forget writes without replaying them or cancelling the run", async () => {
    const { provider, run, write, onTransportError } = harness();
    await provider.start(job);
    await expect(provider.attach("run1", -1)).rejects.toThrow(/cursor/);
    const channel = await provider.attach("run1");
    const closed = new Promise((resolve) => channel.onClose(resolve));
    write.mockRejectedValueOnce(new Error("network"));
    channel.send(progress);
    await expect(closed).resolves.toBe("closed");
    expect(onTransportError).toHaveBeenCalledWith("write");
    expect(write).toHaveBeenCalledOnce();
    expect(run.cancel).not.toHaveBeenCalled();
  });

  it("rejects malformed output without executing it or fabricating a terminal job", async () => {
    const { provider, push, onTransportError } = harness();
    await provider.start(job);
    const channel = await provider.attach("run1");
    const listener = vi.fn();
    channel.onMessage(listener);
    const close = new Promise((resolve) => channel.onClose(resolve));
    push.enqueue({ kind: "bytes", data: "wrong type" });
    await expect(close).resolves.toBe("closed");
    expect(listener).not.toHaveBeenCalled();
    expect(onTransportError).toHaveBeenCalledWith("read");
    expect((await provider.status("run1")).state).toBe("running");
  });
});
