/**
 * trace.ts — the agent.generate OTel subtree seam (FR-012). Default is a runnable no-op sink;
 * when a host opener is supplied, the context attributes are stamped on the opened span.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetDefaultAgentSpanOpener } from "../src/otlp-span.js";
import { startAgentSpan, NOOP_SPAN } from "../src/trace.js";
import type { AgentGenerateContext } from "../src/trace.js";
import { recordingSpan } from "./fixtures.js";

const ctx: AgentGenerateContext = {
  "ever.data_version": "d1",
  "ever.kit_version": "k1",
  "ever.tier": 3,
};

// An Ever One console session sets the OTLP variables: the no-opener case is the unset one here.
beforeEach(() => {
  vi.stubEnv("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", "");
  vi.stubEnv("OTEL_EXPORTER_OTLP_ENDPOINT", "");
  resetDefaultAgentSpanOpener();
});
afterEach(() => {
  vi.unstubAllEnvs();
  resetDefaultAgentSpanOpener();
});

describe("startAgentSpan", () => {
  it("returns the no-op sink when no host opener is wired (adapter still runs)", () => {
    expect(startAgentSpan(ctx)).toBe(NOOP_SPAN);
  });

  it("opens the host span and stamps the provenance context attributes on it", () => {
    const span = recordingSpan();
    const sink = startAgentSpan(ctx, () => span);
    expect(sink).toBe(span);
    expect(span.attrs["ever.data_version"]).toBe("d1");
    expect(span.attrs["ever.kit_version"]).toBe("k1");
    expect(span.attrs["ever.tier"]).toBe(3);
  });
});

describe("NOOP_SPAN", () => {
  it("accepts every sink call without throwing", () => {
    expect(() => {
      NOOP_SPAN.setAttributes({ "cost.usd": 0 });
      NOOP_SPAN.addEvent({ name: "validate", ok: true });
      NOOP_SPAN.recordError("tool-failed", "x");
      NOOP_SPAN.end();
    }).not.toThrow();
  });
});
