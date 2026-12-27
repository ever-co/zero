/**
 * Executable replay round-trip (003 FR-024 / NFR-002; §15.2, Constitution P3).
 *
 * The load-bearing guarantee this file proves: a STORED trace actually reproduces the projected
 * output — not merely "the fields can be rebuilt" (that is covered structurally in
 * trace-improvements.test.ts). We drive the REAL `createRuntime().handle()` pipeline: serve a
 * request, capture the trace the persist stage wrote, then `replayTrace(...)` it back through the
 * live `handle` seam and assert the reproduced body is BYTE-IDENTICAL for a fixed
 * (intent, dataVersion, seed) while the versions still match — and that version drift is surfaced,
 * not silently ignored (NFR-002).
 */

import { describe, it, expect } from "vitest";
import {
  createRuntime,
  InMemoryTraceSink,
  replayTrace,
  httpRequestFromTrace,
  DEFAULT_MODEL_VERSION,
  type RouteManifest,
  type ReplayVersions,
} from "../src/index.js";
import { makeProviders, makeFakeAgent, planFor } from "./fakes.js";

const manifest: RouteManifest = {
  version: "data-v1",
  routes: [{ pattern: "/jobs", parameterized: false }],
};

/**
 * The "current world" a replay is checked against — sourced from the trace itself so the versions
 * match exactly (the trace's dataVersion comes from the grounding snapshot, not the manifest). This
 * mirrors how a live host derives the current data/model/kit versions to gate a replay.
 */
function versionsFromTrace(trace: {
  dataVersion: string;
  modelVersion: string;
  kitVersion: string;
}): ReplayVersions {
  return {
    dataVersion: trace.dataVersion,
    modelVersion: trace.modelVersion,
    kitVersion: trace.kitVersion,
  };
}

describe("replayTrace — a stored trace reproduces the projected output byte-for-byte (FR-024/NFR-002)", () => {
  it("serve → capture trace → replay yields a byte-identical body (versions unchanged)", async () => {
    const traceSink = new InMemoryTraceSink();
    const providers = makeProviders({ agent: makeFakeAgent({ plan: planFor("jobs-replay") }) });
    const runtime = createRuntime(providers, { manifest, traceSink });

    // --- Original serve (a cold miss): the persist stage writes the replayable trace. ---
    const original = await runtime.handle(
      new Request("https://site.local/jobs?team=robotics", { headers: { accept: "text/html" } }),
    );
    const originalBody = await original.text(); // draining also completes the §10 cache fill
    expect(original.status).toBe(200);

    const trace = traceSink.last();
    expect(trace, "the persist stage must have written a trace").toBeDefined();
    // The trace pins the deterministic-replay coordinates: the default model version + a numeric seed.
    expect(trace!.modelVersion).toBe(DEFAULT_MODEL_VERSION);
    expect(trace!.seed).toBeTypeOf("number");

    // --- Replay the SAME trace through the live pipeline. Versions match ⇒ replayable. ---
    const result = await replayTrace(trace!, versionsFromTrace(trace!), (req) => runtime.handle(req), {
      route: "/jobs",
    });
    expect(result.drift).toEqual([]);
    expect(result.replayable).toBe(true);

    const replayedBody = await result.response.text();
    // The load-bearing assertion: byte-identical reproduction for a fixed (intent, dataVersion, seed).
    expect(replayedBody).toBe(originalBody);
    expect(result.response.status).toBe(200);
  });

  it("reconstructs the request from the trace: same route, stable query, audience-matched Accept", async () => {
    const traceSink = new InMemoryTraceSink();
    const providers = makeProviders({ agent: makeFakeAgent({ plan: planFor("jobs-json") }) });
    const runtime = createRuntime(providers, { manifest, traceSink });

    // An AGENT request so the trace's audience is a non-human surface — the replay must re-resolve to it.
    await (
      await runtime.handle(
        new Request("https://site.local/jobs?team=robotics", {
          headers: { accept: "application/json" },
        }),
      )
    ).text();

    const trace = traceSink.last()!;
    const req = httpRequestFromTrace(trace, { route: "/jobs", origin: "https://site.local" });
    const url = new URL(req.url);
    expect(url.pathname).toBe("/jobs");
    expect(url.searchParams.get("team")).toBe("robotics");
    // The Accept header maps the trace's agent audience back to a request that re-resolves to it.
    expect(req.headers.get("accept")).toBe("application/json");
  });

  it("surfaces version drift instead of pretending a byte-exact replay (NFR-002)", async () => {
    const traceSink = new InMemoryTraceSink();
    const providers = makeProviders({ agent: makeFakeAgent({ plan: planFor("jobs-drift") }) });
    const runtime = createRuntime(providers, { manifest, traceSink });

    await (await runtime.handle(new Request("https://site.local/jobs"))).text();
    const trace = traceSink.last()!;

    // A moved kit version means replay would re-generate under new inputs — NOT byte-exact.
    const drifted = { ...versionsFromTrace(trace), kitVersion: "kit-v2" };
    const result = await replayTrace(trace, drifted, (req) => runtime.handle(req), { route: "/jobs" });
    expect(result.replayable).toBe(false);
    expect(result.drift).toEqual(["kitVersion"]);
  });
});
