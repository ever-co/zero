/**
 * T030 (035-runtime-provider) — active-runtime OBSERVABILITY (FR-012). When an active runtime is wired
 * into `ResolvedProviders.runtime`, createRuntime emits a one-shot `runtime.active` span naming WHICH
 * runtime is active (handle kind + capabilities) against the existing telemetry seam. Optional +
 * absent-safe: the default NoopTelemetry records nothing, and an absent `providers.runtime` emits no
 * span (byte-identical to the prior behaviour). Composes with the pipeline's per-request spans.
 *
 * Grounding: docs/specs/035-runtime-provider/{spec.md FR-012, tasks.md T030}; §15 (host owns observability).
 */

import { describe, it, expect } from "vitest";
import { createNativeRuntime } from "@ever-zero/core";
import {
  createRuntime,
  type Span,
  type Telemetry,
  type RouteManifest,
} from "../src/index.js";
import { makeProviders, makeFakeAgent } from "./fakes.js";

const MANIFEST: RouteManifest = { version: "1", routes: [{ pattern: "/", parameterized: false }] };

interface RecordedSpan {
  name: string;
  attributes?: Record<string, string | number | boolean>;
}

/** A recording telemetry that captures every span name + initial attributes. */
function recordingTelemetry(): Telemetry & { spans: RecordedSpan[] } {
  const spans: RecordedSpan[] = [];
  return {
    spans,
    startSpan(name: string, attributes?: Record<string, string | number | boolean>): Span {
      spans.push(attributes === undefined ? { name } : { name, attributes });
      return { setAttribute() {}, recordException() {}, end() {} };
    },
  };
}

describe("T030 · active-runtime observability span", () => {
  it("emits a runtime.active span naming the wired runtime (handle kind + capabilities)", async () => {
    const agent = makeFakeAgent();
    const native = createNativeRuntime(agent);
    const handle = await native.boot({ options: {}, secret: () => undefined });
    const telemetry = recordingTelemetry();

    createRuntime(makeProviders({ agent, runtime: { provider: native, handle } }), {
      manifest: MANIFEST,
      telemetry,
    });

    const active = telemetry.spans.find((s) => s.name === "runtime.active");
    expect(active).toBeDefined();
    expect(active?.attributes?.handleKind).toBe("in-process");
    expect(active?.attributes?.request).toBe(true);
    // The native runtime honestly reports the optional facets absent.
    expect(active?.attributes?.sessions).toBe(false);
    expect(active?.attributes?.channels).toBe(false);
    expect(active?.attributes?.schedules).toBe(false);
  });

  it("emits NO runtime.active span when providers.runtime is absent (byte-identical default)", () => {
    const telemetry = recordingTelemetry();
    createRuntime(makeProviders(), { manifest: MANIFEST, telemetry });
    expect(telemetry.spans.find((s) => s.name === "runtime.active")).toBeUndefined();
  });
});
