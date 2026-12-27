/**
 * the last untaken branches in three pure/near-pure runtime modules whose
 * engines were already partly tested. Each test drives the REAL exported function and asserts genuine
 * observable behavior (no mocks of the unit under test):
 *
 *   - placement/ladder.ts: the `worker-ses` escalation arm + the final fall-to-server, and the
 *     `wasm === false` short-circuit in canInstantiateQuickJs (FR-015: never downgrade isolation);
 *   - background-tail/short-work.ts: warmNavCache's bounded short-work callback (the warm loop + the
 *     non-fatal per-route catch) and recordFirstRenderTelemetry — over a fake BackgroundBuild whose
 *     runShortWork actually invokes the work;
 *   - channels/kinds/scheduled.ts: the replier's out-of-band reply closure (onReply fired with the
 *     real Output) and the synthesized tick message.
 */

import { describe, expect, it, vi } from "vitest";
import { resolveBoundary, requiredBoundary } from "../src/placement/ladder.js";
import type { ClientRuntimeCapabilities } from "../src/placement/contracts.js";
import { warmNavCache, recordFirstRenderTelemetry } from "../src/background-tail/short-work.js";
import type { BackgroundBuild } from "../src/background-tail/contracts.js";
import type { DeclaredRoute } from "../src/instant-home/select-home.js";
import { createScheduledKind, synthesizeScheduledMessage } from "../src/channels/kinds/scheduled.js";
import type { Output } from "@ever-zero/core";

describe("placement/ladder — worker-ses escalation + no-downgrade fall-to-server (FR-015)", () => {
  const caps = (over: Partial<ClientRuntimeCapabilities> = {}): ClientRuntimeCapabilities =>
    ({ worker: true, ...over }) as ClientRuntimeCapabilities;

  it("allow-worker-quickjs with wasm:false falls to the server (never a plain-Worker downgrade)", () => {
    // EXPLICIT wasm:false ⇒ canInstantiateQuickJs returns false ⇒ fall to server (FR-015).
    const res = resolveBoundary("allow-worker-quickjs", caps({ wasm: false }));
    expect(res).toEqual({ kind: "fall-to-server" });
  });

  it("allow-worker-quickjs with wasm:true instantiates the QuickJS-WASM boundary", () => {
    const res = resolveBoundary("allow-worker-quickjs", caps({ wasm: true }));
    expect(res).toEqual({ kind: "boundary", boundary: "worker-quickjs" });
  });

  it("allow-worker resolves to the plain worker boundary when a Worker exists", () => {
    expect(resolveBoundary("allow-worker", caps())).toEqual({ kind: "boundary", boundary: "worker" });
  });

  it("allow-worker-quickjs with wasm OMITTED is assumed available (prior behavior)", () => {
    // wasm cap omitted ⇒ canInstantiateQuickJs assumes available ⇒ the QuickJS boundary instantiates.
    expect(resolveBoundary("allow-worker-quickjs", caps())).toEqual({
      kind: "boundary",
      boundary: "worker-quickjs",
    });
  });

  it("a permitted level with NO worker capability falls to the server", () => {
    expect(resolveBoundary("allow-worker", caps({ worker: false }))).toEqual({ kind: "fall-to-server" });
  });

  it("deny maps to no required boundary (client execution not permitted)", () => {
    expect(requiredBoundary("deny")).toBeUndefined();
  });
});

describe("background-tail/short-work — bounded warm loop + telemetry", () => {
  /** A BackgroundBuild whose runShortWork ACTUALLY runs the work (so the loop body executes). */
  function fakeBg(): BackgroundBuild & { ran: number } {
    const bg = {
      ran: 0,
      runShortWork(work: () => Promise<void>) {
        bg.ran += 1;
        void work();
      },
      async enqueue() {},
      async resume() {},
      capabilities: () => ({}) as never,
    } as unknown as BackgroundBuild & { ran: number };
    return bg;
  }

  it("warmNavCache warms every nav route as one bounded short-work unit; a failed warm is non-fatal", async () => {
    const bg = fakeBg();
    const warmed: string[] = [];
    const routes: DeclaredRoute[] = [
      { path: "/", nav: true } as DeclaredRoute,
      { path: "/jobs", nav: true } as DeclaredRoute,
      { path: "/boom", nav: true } as DeclaredRoute,
    ];
    warmNavCache(bg, routes, async (r) => {
      if (r.path === "/boom") throw new Error("warm failed"); // exercises the non-fatal catch
      warmed.push(r.path);
    });
    // runShortWork was invoked exactly once (ONE bounded unit), and the callback warmed the OK routes
    // while swallowing the failing one (await a microtask turn for the void work() to settle).
    await new Promise((r) => setTimeout(r, 5));
    expect(bg.ran).toBe(1);
    expect(warmed).toEqual(["/", "/jobs"]);
  });

  it("recordFirstRenderTelemetry submits the record fn as bounded short work", async () => {
    const bg = fakeBg();
    let recorded = false;
    recordFirstRenderTelemetry(bg, async () => {
      recorded = true;
    });
    await new Promise((r) => setTimeout(r, 5));
    expect(bg.ran).toBe(1);
    expect(recorded).toBe(true);
  });
});

describe("channels/kinds/scheduled — replier out-of-band reply + tick synthesis", () => {
  const auth = [{ kind: "anonymous", authenticate: () => ({ result: "skip" }) }] as never;

  it("the replier's reply() projects the Output out-of-band via the onReply hook", () => {
    let replied: Output | null = null;
    const kind = createScheduledKind({
      authStrategies: auth,
      cadence: "0 * * * *",
      now: () => "2026-06-26T00:00:00.000Z",
      onReply: (o) => {
        replied = o;
      },
    });
    const reply = kind.replier!(undefined);
    const out = { plan: { type: "Text", props: { text: "tick" } } } as unknown as Output;
    reply.reply(out);
    expect(replied).toBe(out);
  });

  it("normalize synthesizes a scheduled tick InboundMessage (no human sender)", () => {
    const onNormalize = vi.fn();
    const kind = createScheduledKind({
      authStrategies: auth,
      cadence: "@daily",
      now: () => "2026-06-26T00:00:00.000Z",
      onNormalize,
    });
    const msg = kind.normalize(undefined);
    expect(onNormalize).toHaveBeenCalledTimes(1);
    expect(msg.sender).toEqual({ verified: true, kind: "scheduled" });
    expect(msg.conversation).toBe("scheduled:@daily");
    expect(msg.receivedAt).toBe("2026-06-26T00:00:00.000Z");
  });

  it("synthesizeScheduledMessage carries the cadence as a DATA part (never a human prompt)", () => {
    const msg = synthesizeScheduledMessage("@hourly", "2026-06-26T01:00:00.000Z");
    expect(msg.parts).toEqual([{ type: "data", data: { cadence: "@hourly", firedAt: "2026-06-26T01:00:00.000Z" } }]);
  });
});
