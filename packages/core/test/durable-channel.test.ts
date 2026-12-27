/**
 * DurableChannel + the in-process pipe/provider — byte/event round-trips, close-once, and the
 * transport-agnostic invariants (055 FR-004/FR-006/FR-007; NFR-001/NFR-007; I2/I3/I6/I7).
 * @ever-zero/core · packages/core/test/durable-channel.test.ts
 *
 * Covers T008 (both `DurableMessage` variants round-trip; `onClose` fires once with a terminal
 * reason; the local pipe's `publishUrl` is `undefined`; NO core field is a relay URL except the
 * optional `publishUrl`), the creds-free floor end-to-end (start→attach→bytes→end with ZERO
 * credentials), the request-boundary discipline (a job stays `running` across a simulated
 * timeout; `ended` only on explicit `end`), and the carry-never-execute discipline (bytes are
 * delivered VERBATIM — the channel interprets nothing; P6/FR-011).
 */

import { describe, it, expect } from "vitest";

import {
  createInProcessDurablePipe,
  createInProcessDurableProvider,
  type DurableMessage,
} from "../src/index.js";

const bytes = (...values: number[]): DurableMessage => ({
  kind: "bytes",
  data: new Uint8Array(values),
});

describe("the in-process pipe — a real bidirectional byte/event channel (FR-007, T008)", () => {
  it("round-trips BOTH message variants in BOTH directions", () => {
    const pipe = createInProcessDurablePipe("job-1");
    const seenByViewer: DurableMessage[] = [];
    const seenByJob: DurableMessage[] = [];
    pipe.viewer.onMessage((m) => seenByViewer.push(m));
    pipe.job.onMessage((m) => seenByJob.push(m));

    pipe.job.send(bytes(104, 105)); // downlink bytes ("hi")
    pipe.job.send({ kind: "event", name: "rebake:progress", data: { done: 3 } }); // downlink event
    pipe.viewer.send(bytes(3)); // uplink bytes (ctrl-c)
    pipe.viewer.send({ kind: "event", name: "resize", data: { cols: 80, rows: 24 } }); // uplink event

    expect(seenByViewer).toEqual([
      bytes(104, 105),
      { kind: "event", name: "rebake:progress", data: { done: 3 } },
    ]);
    expect(seenByJob).toEqual([bytes(3), { kind: "event", name: "resize", data: { cols: 80, rows: 24 } }]);
  });

  it("bytes are delivered VERBATIM — carried, never interpreted or executed (P6, I7)", () => {
    const pipe = createInProcessDurablePipe("job-x");
    // A payload that LOOKS like code: if anything executed it, the marker would flip.
    let executed = false;
    (globalThis as Record<string, unknown>)["__durableMarker"] = () => {
      executed = true;
    };
    const payload = new TextEncoder().encode("__durableMarker()");
    let received: Uint8Array | undefined;
    pipe.viewer.onMessage((m) => {
      if (m.kind === "bytes") received = m.data;
    });
    pipe.job.send({ kind: "bytes", data: payload });
    expect(received).toEqual(payload); // verbatim
    expect(executed).toBe(false); // never executed
    delete (globalThis as Record<string, unknown>)["__durableMarker"];
  });

  it("onClose fires ONCE per subscriber with the terminal reason; close is idempotent", () => {
    const pipe = createInProcessDurablePipe("job-2");
    const reasons: string[] = [];
    pipe.viewer.onClose((r) => reasons.push(`viewer:${r}`));
    pipe.job.onClose((r) => reasons.push(`job:${r}`));
    pipe.close("completed");
    pipe.close("crashed"); // second close is a no-op — the FIRST reason stands
    expect(reasons).toEqual(["viewer:completed", "job:completed"]);
    expect(pipe.closed).toBe(true);
  });

  it("a late onClose subscriber still hears the terminal reason once (never a dead channel)", () => {
    const pipe = createInProcessDurablePipe("job-3");
    pipe.close("closed");
    const reasons: string[] = [];
    pipe.viewer.onClose((r) => reasons.push(r));
    expect(reasons).toEqual(["closed"]);
  });

  it("sends after close are dropped quietly (never throw mid-teardown)", () => {
    const pipe = createInProcessDurablePipe("job-4");
    pipe.close("completed");
    expect(() => pipe.viewer.send(bytes(1))).not.toThrow();
    expect(() => pipe.job.send(bytes(2))).not.toThrow();
  });

  it("the transport-agnostic invariant: publishUrl is undefined and NO field is a relay URL (I3)", () => {
    const pipe = createInProcessDurablePipe("job-5");
    for (const end of [pipe.viewer, pipe.job]) {
      expect(end.publishUrl).toBeUndefined();
      for (const [key, value] of Object.entries(end)) {
        if (typeof value !== "string") continue;
        expect(value, `channel field ${key} must not be a URL`).not.toMatch(/^(wss?|https?):\/\//);
      }
    }
  });

  it("unsubscribe handles actually unsubscribe", () => {
    const pipe = createInProcessDurablePipe("job-6");
    const seen: DurableMessage[] = [];
    const off = pipe.viewer.onMessage((m) => seen.push(m));
    pipe.job.send(bytes(1));
    off();
    pipe.job.send(bytes(2));
    expect(seen).toEqual([bytes(1)]);
  });
});

describe("the creds-free floor end-to-end — start→attach→bytes→end with ZERO creds (FR-006)", () => {
  it("runs a real tiny job over the in-process pipe for every kind", async () => {
    const provider = createInProcessDurableProvider();
    for (const kind of ["console", "rebake", "task"]) {
      const handle = await provider.start({ kind, ref: "demo" });
      expect(handle.runner).toBe("process");
      expect(handle.state).toBe("running");
      expect(handle.ready).toBe(true);

      const viewer = await provider.attach(handle.id);
      expect(viewer.publishUrl).toBeUndefined(); // in-process pipe, no hosted publish leg (I2)

      // The host-side job body pumps the JOB end; the viewer hears it — a REAL round-trip.
      const job = provider.jobChannel(handle.id);
      expect(job).toBeDefined();
      const downlink: DurableMessage[] = [];
      const uplink: DurableMessage[] = [];
      viewer.onMessage((m) => downlink.push(m));
      job!.onMessage((m) => uplink.push(m));
      job!.send(bytes(111, 107)); // "ok"
      viewer.send({ kind: "event", name: "ping" });
      expect(downlink).toEqual([bytes(111, 107)]);
      expect(uplink).toEqual([{ kind: "event", name: "ping" }]);

      const reasons: string[] = [];
      viewer.onClose((r) => reasons.push(r));
      await provider.end(handle.id, "completed");
      expect(reasons).toEqual(["completed"]);
      expect((await provider.status(handle.id)).state).toBe("ended");
      expect((await provider.status(handle.id)).endedReason).toBe("completed");
    }
  });

  it("survives a simulated request/HTTP timeout — running until an EXPLICIT end (NFR-007, I6)", async () => {
    const provider = createInProcessDurableProvider();
    const handle = await provider.start({ kind: "console", ref: "boundary" });
    // Simulate the request that started the job timing out + a later, separate request polling.
    await new Promise((r) => setTimeout(r, 30));
    const later = await provider.status(handle.id);
    expect(later.state).toBe("running"); // NOT ended by any timeout
    expect(later.endedReason).toBeUndefined();
    await provider.end(handle.id, "closed");
    expect((await provider.status(handle.id)).state).toBe("ended");
  });

  it("end is idempotent and an unknown job id is a clear error (FR-004)", async () => {
    const provider = createInProcessDurableProvider();
    const handle = await provider.start({ kind: "task", ref: "p" });
    await provider.end(handle.id, "completed");
    await expect(provider.end(handle.id, "crashed")).resolves.toBeUndefined();
    expect((await provider.status(handle.id)).endedReason).toBe("completed"); // first reason stands
    await expect(provider.status("nope")).rejects.toThrow(/unknown durable job/);
  });
});
