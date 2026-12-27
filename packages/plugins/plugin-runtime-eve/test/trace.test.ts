/**
 * @ever-zero/plugin-runtime-eve · test/trace.test.ts — runtime observability spans (T036, U8).
 *
 * Role under test: `emitRuntimeSpan` records which runtime is active + the run mode + the service
 *   boot/teardown + the `eve/client` request subtree against the host 035 `SpanSink` (consistent with
 *   007). NO secret value ever enters a span (NFR-002): the emit helper forwards only the structural
 *   attrs the caller supplies + a guard that strips any attr whose value looks like a resolved secret.
 *
 * FR/CON: FR-015 (observability), NFR-002 (no secret value in a span), Constitution P9.
 *
 * TDD: RED until T036 lands `src/trace.ts` (the U1 stub throws NotImplementedError). Creds-free + offline.
 */

import { describe, expect, it } from "vitest";

import type { RuntimeCtx } from "@ever-zero/core";

import { emitRuntimeSpan, EVE_SPAN_NAMES } from "../src/trace.js";
import { createEveRuntime } from "../src/runtime.js";
import {
  createFakeEveClient,
  createRecordingSpanSink,
  fakeSecret,
  fakeEveOptions,
  FAKE_SECRETS,
} from "./fixtures/eve.js";

describe("trace — runtime observability spans (FR-015)", () => {
  it("EVE_SPAN_NAMES are stable, secret-free structural names", () => {
    expect(EVE_SPAN_NAMES.boot).toBe("runtime.eve.boot");
    expect(EVE_SPAN_NAMES.teardown).toBe("runtime.eve.teardown");
    expect(EVE_SPAN_NAMES.request).toBe("runtime.eve.request");
  });

  it("emits a boot span carrying the active runtime + run mode (structural attrs)", () => {
    const sink = createRecordingSpanSink();
    emitRuntimeSpan(sink, EVE_SPAN_NAMES.boot, { runtime: "eve", mode: "subprocess" });
    expect(sink.spans).toHaveLength(1);
    const span = sink.spans[0]!;
    expect(span.name).toBe("runtime.eve.boot");
    expect(span.attrs?.["runtime"]).toBe("eve");
    expect(span.attrs?.["mode"]).toBe("subprocess");
  });

  it("emits a teardown span + a request span (the eve/client request subtree)", () => {
    const sink = createRecordingSpanSink();
    emitRuntimeSpan(sink, EVE_SPAN_NAMES.request, { runtime: "eve" });
    emitRuntimeSpan(sink, EVE_SPAN_NAMES.teardown, { runtime: "eve", mode: "subprocess" });
    expect(sink.spans.map((s) => s.name)).toEqual([
      "runtime.eve.request",
      "runtime.eve.teardown",
    ]);
  });

  it("a span with no attrs is recorded with just the name", () => {
    const sink = createRecordingSpanSink();
    emitRuntimeSpan(sink, EVE_SPAN_NAMES.boot);
    expect(sink.spans[0]).toEqual({ name: "runtime.eve.boot" });
  });

  it("NEVER records a secret VALUE — an attr whose value equals a resolved secret is dropped (NFR-002)", () => {
    const sink = createRecordingSpanSink();
    // A buggy caller accidentally passes a resolved secret value as an attr. The guard must strip it.
    emitRuntimeSpan(sink, EVE_SPAN_NAMES.boot, {
      runtime: "eve",
      // by-NAME is fine (it is a name, not a value):
      baseUrlSecret: "EVE_BASE_URL",
      // a resolved VALUE must NOT survive into the span:
      token: FAKE_SECRETS.AI_GATEWAY_API_KEY,
    });
    const attrs = sink.spans[0]!.attrs ?? {};
    expect(attrs["runtime"]).toBe("eve");
    expect(attrs["baseUrlSecret"]).toBe("EVE_BASE_URL");
    // The resolved-secret value was redacted (not present, or replaced by a redaction marker).
    const serialized = JSON.stringify(attrs);
    expect(serialized).not.toContain(FAKE_SECRETS.AI_GATEWAY_API_KEY);
  });

  it("an attr value that merely LOOKS like a high-entropy credential is redacted (defensive, NFR-002)", () => {
    const sink = createRecordingSpanSink();
    const literalSecret = "sk-live-" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8";
    emitRuntimeSpan(sink, EVE_SPAN_NAMES.request, { runtime: "eve", leaked: literalSecret });
    const serialized = JSON.stringify(sink.spans[0]!.attrs ?? {});
    expect(serialized).not.toContain(literalSecret);
  });

  it("is a no-op when no SpanSink is wired (observability is optional; never throws)", () => {
    expect(() => emitRuntimeSpan(undefined, EVE_SPAN_NAMES.boot, { runtime: "eve" })).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// The runtime emits boot/teardown/request spans against RuntimeCtx.trace (FR-015).
// ---------------------------------------------------------------------------

function recordingSpawn() {
  const spawn = (command: string, args: readonly string[]) => {
    void command;
    let exitListener: ((c: number | null) => void) | undefined;
    if (args[0] === "build") queueMicrotask(() => exitListener?.(0));
    return {
      kill: () => true,
      on: (_e: "exit", l: (c: number | null) => void) => {
        exitListener = l;
      },
    };
  };
  return { spawn };
}

describe("trace — the runtime records boot/request/teardown against RuntimeCtx.trace (FR-015)", () => {
  function bootCtx(sink: ReturnType<typeof createRecordingSpanSink>): RuntimeCtx {
    const client = createFakeEveClient();
    return {
      options: {
        ...fakeEveOptions,
        spawn: recordingSpawn().spawn,
        makeClient: () => client,
        readiness: { maxAttempts: 1, intervalMs: 0 },
      },
      secret: fakeSecret(),
      trace: sink,
    };
  }

  it("boot emits a runtime.eve.boot span (runtime + mode); teardown emits runtime.eve.teardown", async () => {
    const sink = createRecordingSpanSink();
    const runtime = createEveRuntime(bootCtx(sink));
    const handle = await runtime.boot(bootCtx(sink));
    await runtime.teardown(handle);

    const names = sink.spans.map((s) => s.name);
    expect(names).toContain("runtime.eve.boot");
    expect(names).toContain("runtime.eve.teardown");
    const bootSpan = sink.spans.find((s) => s.name === "runtime.eve.boot");
    expect(bootSpan?.attrs?.["runtime"]).toBe("eve");
    expect(bootSpan?.attrs?.["mode"]).toBe("subprocess");
  });

  it("requestFacet emits a runtime.eve.request span; no secret value lands in any span", async () => {
    const sink = createRecordingSpanSink();
    const runtime = createEveRuntime(bootCtx(sink));
    const handle = await runtime.boot(bootCtx(sink));
    runtime.requestFacet(handle);
    expect(sink.spans.some((s) => s.name === "runtime.eve.request")).toBe(true);
    // No resolved secret value crossed into any recorded span (NFR-002).
    const serialized = JSON.stringify(sink.spans);
    for (const value of Object.values(FAKE_SECRETS)) {
      // EVE_BASE_URL is a non-secret origin not emitted; the others must never appear.
      if (value === FAKE_SECRETS.EVE_BASE_URL) continue;
      expect(serialized).not.toContain(value);
    }
  });
});
