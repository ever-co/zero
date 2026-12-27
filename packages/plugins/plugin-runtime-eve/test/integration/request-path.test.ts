/**
 * @ever-zero/plugin-runtime-eve · test/integration/request-path.test.ts — the request path end-to-end (T032).
 *
 * Role under test: selecting `runtime: eve` makes the request-path synthesis obtain the Eve
 *   `AgentProvider` from the ACTIVE runtime (035 FR-003) over the FAKE `eve/client`. This test proves
 *   ONE turn flows facts → Eve session → `Untrusted` `Output` → the §58 gate, creds-free:
 *     1. boot the `EveRuntimeProvider` (subprocess, injected fake client + spawn; no real `eve start`);
 *     2. resolve its `requestFacet()` — the @ever-zero/core `AgentProvider` the synthesis path consumes;
 *     3. drive one turn (grounded intent framed as DATA) and collect the streamed `Delta`s + `Output`;
 *     4. the `Output` is `Untrusted` BY CONSTRUCTION (`Output = Untrusted<OutputPayload>`) — the facet
 *        adds no trusted/bypass path; the §58 gate (016, the REAL `createDefaultPolicyGate`) is what
 *        CLEARS model-authored code downstream (it clears a clean unit + rejects an injected escape),
 *        proving the plugin never short-circuits the gate (FR-014, Principles 5/6).
 *
 * The seam under build (the runtime + its facets) is REAL; only the EXTERNAL `eve/client` is a scripted
 * fake (NFR-009). Creds-free / offline: no eve installed, no network, no model key.
 *
 * FR/CON: FR-008 (request path over the public surface), FR-014/P6 (Untrusted output; content is data,
 *   never re-injected as a prompt), acceptance #6.
 */

import { describe, expect, it, vi } from "vitest";

import {
  createDefaultPolicyGate,
  isFinal,
  isGatePass,
  isGateReject,
  brandUntrusted,
} from "@ever-zero/core";
import type {
  AgentProvider,
  Delta,
  GateContext,
  GeneratedCode,
  Output,
  RuntimeCtx,
  SafetyProfile,
} from "@ever-zero/core";

import { createEveRuntime } from "../../src/runtime.js";
import {
  createFakeEveClient,
  fakeSecret,
  fakeEveOptions,
  type FakeEveClient,
} from "../fixtures/eve.js";

// ---------------------------------------------------------------------------
// Creds-free boot context: a subprocess runtime over an INJECTED fake client + spawn.
// ---------------------------------------------------------------------------

/** A spy spawn: `eve build` exits 0 so the supervisor proceeds; `eve start` stays up (long-lived). */
function recordingSpawn() {
  const spawn = (command: string, args: readonly string[]) => {
    void command;
    let exitListener: ((c: number | null) => void) | undefined;
    if (args[0] === "build") queueMicrotask(() => exitListener?.(0));
    return {
      kill: vi.fn(() => true),
      on: (_e: "exit", l: (c: number | null) => void) => {
        exitListener = l;
      },
    };
  };
  return { spawn };
}

function bootCtx(client: FakeEveClient): RuntimeCtx {
  return {
    options: {
      ...fakeEveOptions,
      spawn: recordingSpawn().spawn,
      makeClient: () => client,
      readiness: { maxAttempts: 1, intervalMs: 0 },
    },
    secret: fakeSecret(),
  };
}

async function collect(stream: AsyncIterable<Delta>): Promise<Delta[]> {
  const out: Delta[] = [];
  for await (const d of stream) out.push(d);
  return out;
}

const STRICT: SafetyProfile = {
  name: "strict",
  floor: { noIframeEver: true, inertHtmlDefault: true, sriPinningRequired: true },
};
const GATE_CTX: GateContext = { routeId: "/dashboard", clientId: "anon" };

describe("request-path (integration) — facts → Eve session → Untrusted Output → §58 gate (T032)", () => {
  it("the active runtime yields a working @ever-zero/core AgentProvider (035 FR-003) over the fake client", async () => {
    const client = createFakeEveClient();
    const runtime = createEveRuntime(bootCtx(client));
    const handle = await runtime.boot(bootCtx(client));

    const facet: AgentProvider = runtime.requestFacet(handle);
    expect(typeof facet.generate).toBe("function");
    expect(typeof facet.stream).toBe("function");

    await runtime.teardown(handle);
  });

  it("one grounded turn flows facts → Eve session → a final Output (the grounding rode as DATA)", async () => {
    // A client that records the turn message + context, so we prove grounding is DATA, never a prompt.
    const recorded: { message?: string; context?: unknown } = {};
    const base = createFakeEveClient();
    const client: FakeEveClient = {
      get openedSessions() {
        return base.openedSessions;
      },
      get healthChecks() {
        return base.healthChecks;
      },
      async createSession(id?: string) {
        const session = await base.createSession(id);
        return {
          id: session.id,
          stream(opts) {
            recorded.message = opts.message;
            recorded.context = opts.context;
            return session.stream(opts);
          },
        };
      },
      health: base.health.bind(base),
    };

    const runtime = createEveRuntime(bootCtx(client as FakeEveClient));
    const handle = await runtime.boot(bootCtx(client as FakeEveClient));
    const facet = runtime.requestFacet(handle);

    const deltas = await collect(
      facet.stream({ intent: "render the dashboard", grounding: [{ id: "f1", text: "fact" }] }),
    );

    // A session was opened on the active runtime's client (035 FR-003: provider from the runtime).
    expect(base.openedSessions.length).toBe(1);
    // The turn terminated in exactly one final Output.
    const finals = deltas.filter(isFinal);
    expect(finals.length).toBe(1);
    const output: Output = (finals[0] as { output: Output }).output;
    expect(output.plan.type).toBe("page");
    // The grounded facts rode the turn CONTEXT as data (never re-injected as a prompt; P5/P6).
    expect(recorded.message).toContain("render the dashboard");
    expect(recorded.context).toEqual([{ id: "f1", text: "fact" }]);

    await runtime.teardown(handle);
  });

  it("the Output is Untrusted by construction — the §58 gate (not the plugin) clears downstream code", async () => {
    const client = createFakeEveClient();
    const runtime = createEveRuntime(bootCtx(client));
    const handle = await runtime.boot(bootCtx(client));
    const facet = runtime.requestFacet(handle);

    // The facet's Output is `Untrusted<OutputPayload>` BY TYPE — the assignment below would not compile
    // if the facet returned a trusted Output; the plugin adds no trusted/bypass path (FR-014).
    const output: Output = await facet.generate({ intent: "x" });
    expect(output).toBeDefined();

    // The §58 gate (016) is the consumer that CLEARS model-authored code. A clean unit clears...
    const gate = createDefaultPolicyGate();
    const clean = brandUntrusted({
      source: 'import { jsx } from "react/jsx-runtime";\nexport const C = () => jsx("div", { children: "ok" });',
      origin: "tier-3",
    } satisfies GeneratedCode);
    const pass = await gate.gate(clean, STRICT, GATE_CTX);
    expect(isGatePass(pass)).toBe(true);

    // ...and an injected ambient-authority escape is REJECTED (the plugin never short-circuits this).
    const escape = brandUntrusted({
      source: 'export const C = () => eval("danger");',
      origin: "tier-3",
    } satisfies GeneratedCode);
    const reject = await gate.gate(escape, STRICT, GATE_CTX);
    expect(isGateReject(reject)).toBe(true);

    await runtime.teardown(handle);
  });

  it("generate() is one translation path with stream's final (creds-free, fake client only)", async () => {
    const client = createFakeEveClient();
    const runtime = createEveRuntime(bootCtx(client));
    const handle = await runtime.boot(bootCtx(client));
    const facet = runtime.requestFacet(handle);

    const output = await facet.generate({ intent: "x" });
    const streamed = await collect(facet.stream({ intent: "x" }));
    const final = (streamed.filter(isFinal)[0] as { output: Output }).output;
    expect(output.plan.type).toBe(final.plan.type);

    await runtime.teardown(handle);
  });
});
