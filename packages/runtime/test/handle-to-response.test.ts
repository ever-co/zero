/**
 * handle.ts conductor — the `toResponse` empty-body guard.
 *
 * The fixed pipeline conductor (§7) lowers a completed context to an HTTP Response via the private
 * `toResponse`. Its first line is a fail-closed guard: if the pipeline produced NO `ctx.body` (a
 * project stage that did not lower a plan to a streamable body), it throws a typed `projection-failed`
 * RuntimeError rather than serving an empty 200. The conductor's outer try/catch then maps that to the
 * safe error Response (`x-ever-error: projection-failed`, default 500). This drives the guard through
 * the REAL exported `makeConductor` with pass-through stage closures (no model, no network) — the
 * project stage deliberately leaves `ctx.body` unset — and asserts the typed error response, plus the
 * happy path where a body IS set returns a 200 carrying the tier/cache/placement headers.
 */

import { describe, it, expect } from "vitest";
import { makeConductor, type BoundStages } from "../src/handle.js";
import { NoopTelemetry } from "../src/trace/telemetry.js";
import type { PipelineContext, Stage } from "../src/pipeline/context.js";

/** A hooks stub — the conductor body never calls it; it only lives on deps. */
const hooksStub = { hook() {}, async callHook() {} } as never;

/** A stage that merges a partial context patch and passes it on (the pre-bound stage seam). */
function patchStage(patch: (ctx: PipelineContext) => Partial<PipelineContext>): Stage {
  return async (ctx) => ({ ...ctx, ...patch(ctx) });
}

/** Pass-through stages where every stage is a no-op unless overridden. */
function stages(over: Partial<BoundStages> = {}): BoundStages {
  const id: Stage = async (ctx) => ctx;
  return {
    ground: id,
    cache: id,
    generate: id,
    validate: id,
    project: id,
    persist: id,
    ...over,
  };
}

describe("makeConductor — toResponse empty-body guard (projection-failed)", () => {
  it("maps a context with NO body to the safe projection-failed error Response (default 500)", async () => {
    // The project stage runs but does NOT set ctx.body → toResponse's `if (!ctx.body)` guard throws
    // `projection-failed`, which the conductor's outer catch turns into the safe typed error response.
    const handle = makeConductor({
      stages: stages({ project: patchStage(() => ({})) }), // leaves body unset
      telemetry: new NoopTelemetry(),
      hooks: hooksStub,
    });
    const res = await handle(new Request("https://site.local/"));
    expect(res.status).toBe(500);
    expect(res.headers.get("x-ever-error")).toBe("projection-failed");
    // the body is the typed error code only — never raw model/projection output.
    expect(await res.json()).toEqual({ error: "projection-failed" });
  });

  it("returns a 200 with tier/cache/placement headers once a body IS lowered (the happy toResponse path)", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode("ok"));
        c.close();
      },
    });
    const handle = makeConductor({
      stages: stages({
        project: patchStage(() => ({
          body,
          contentType: "text/html; charset=utf-8",
          tier: 1,
          cacheHit: "miss",
          // the post-gate placement header is surfaced when a decision was made.
          placement: { placement: "inline" } as never,
        })),
      }),
      telemetry: new NoopTelemetry(),
      hooks: hooksStub,
    });
    const res = await handle(new Request("https://site.local/"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("x-ever-tier")).toBe("1");
    expect(res.headers.get("x-ever-cache")).toBe("miss");
    expect(res.headers.get("x-ever-placement")).toBe("inline");
    expect(await res.text()).toBe("ok");
  });
});
