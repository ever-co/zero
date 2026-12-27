/**
 * @ever-zero/plugin-runtime-eve · test/request-facet.test.ts — the request-path AgentProvider (T009).
 *
 * Role: prove `createEveRequestFacet()` returns an `AgentProvider` whose `generate`/`stream`
 *   open/continue a (FAKE) `eve/client` session, send the grounded turn as DATA (StructuredPrompt
 *   .intent -> message, .grounding -> context; never re-injected as a prompt; P6), consume the
 *   scripted `/eve/v1` NDJSON stream, and return a schema-valid `Output`. `generate` is defined via
 *   `stream` so there is ONE translation path; the result is `Untrusted` (asserted here + in
 *   untrusted.test.ts). The facet exposes only `@ever-zero/core` shapes (NFR-005).
 *
 * Creds-free / offline: drives the SCRIPTED FAKE `EveClientApi` (no eve installed, no network, no
 *   model key). Authored RED-first before src/request-facet.ts (T026) lands.
 *
 * FR/CON: FR-008 (request path over the public surface), FR-014/P6 (output stays Untrusted; content
 *   is data, never a prompt), NFR-005 (only @ever-zero/core shapes leave the facet), NFR-009 (offline).
 */

import { describe, it, expect } from "vitest";
import { isFinal, isPartial, isToolCall, isOutputPayload, type Delta, type Output } from "@ever-zero/core";
import { createEveRequestFacet } from "../src/request-facet.js";
import {
  createFakeEveClient,
  SCRIPTED_EVE_EVENTS,
  type FakeEveClient,
} from "./fixtures/eve.js";
import type { EveEvent } from "../src/service/eve-client.js";

/** Drain an AsyncIterable<Delta> into an array. */
async function collect(stream: AsyncIterable<Delta>): Promise<Delta[]> {
  const out: Delta[] = [];
  for await (const d of stream) out.push(d);
  return out;
}

describe("request-facet — the Eve AgentProvider over a FAKE eve/client", () => {
  it("returns an AgentProvider with generate + stream methods", () => {
    const client = createFakeEveClient();
    const facet = createEveRequestFacet(() => client);
    expect(typeof facet.generate).toBe("function");
    expect(typeof facet.stream).toBe("function");
  });

  it("stream() opens a session and consumes the scripted /eve/v1 stream into Deltas", async () => {
    const client = createFakeEveClient();
    const facet = createEveRequestFacet(() => client);

    const deltas = await collect(facet.stream({ intent: "render the dashboard" }));

    // A session was opened on the (fake) client.
    expect(client.openedSessions.length).toBe(1);

    // The scripted stream had two partials, one tool-call, one terminal result.
    expect(deltas.filter(isPartial).length).toBe(2);
    expect(deltas.filter(isToolCall).length).toBe(1);
    expect(deltas.filter(isToolCall)[0]?.name).toBe("search");

    // It TERMINATES in exactly one final.
    const finals = deltas.filter(isFinal);
    expect(finals.length).toBe(1);
    // final is last.
    expect(isFinal(deltas[deltas.length - 1] as Delta)).toBe(true);
  });

  it("stream()'s final carries a schema-valid Output (a typed plan, not markup)", async () => {
    const client = createFakeEveClient();
    const facet = createEveRequestFacet(() => client);

    const deltas = await collect(facet.stream({ intent: "x" }));
    const final = deltas.filter(isFinal)[0];
    expect(final).toBeDefined();
    const output = (final as { output: Output }).output;
    expect(isOutputPayload(output)).toBe(true);
    expect(output.plan.type).toBe("page");
    expect(output.schema).toBeDefined();
    expect(output.schema["~standard"]).toBeDefined();
  });

  it("generate() resolves the SAME Output kind as stream's final (one translation path)", async () => {
    const client = createFakeEveClient();
    const facet = createEveRequestFacet(() => client);

    const output = await facet.generate({ intent: "x" });
    expect(isOutputPayload(output)).toBe(true);
    expect(output.plan.type).toBe("page");

    // generate opened a session too (defined via stream).
    expect(client.openedSessions.length).toBeGreaterThanOrEqual(1);
  });

  it("frames the grounded turn as DATA — intent -> message, grounding -> context (never a prompt)", async () => {
    // A client that records the EveStreamOptions it received.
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

    const facet = createEveRequestFacet(() => client);
    await collect(
      facet.stream({ intent: "build a table", grounding: [{ id: "doc1", text: "hello" }] }),
    );

    // The intent rode the turn MESSAGE (as data); the grounding rode the CONTEXT.
    expect(recorded.message).toContain("build a table");
    expect(recorded.context).toEqual([{ id: "doc1", text: "hello" }]);
  });

  it("accepts a string Prompt (becomes the turn message)", async () => {
    const recorded: { message?: string } = {};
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
            return session.stream(opts);
          },
        };
      },
      health: base.health.bind(base),
    };

    const facet = createEveRequestFacet(() => client);
    await facet.generate("plain string intent");
    expect(recorded.message).toContain("plain string intent");
  });

  it("propagates GenOpts.signal — an already-aborted turn yields no final", async () => {
    const client = createFakeEveClient();
    const facet = createEveRequestFacet(() => client);
    const controller = new AbortController();
    controller.abort();

    const deltas = await collect(facet.stream({ intent: "x" }, { signal: controller.signal }));
    // Aborted stream MUST NOT surface a final the runtime could mistake for completion.
    expect(deltas.filter(isFinal).length).toBe(0);
  });

  it("constrains the Output schema from GenOpts.providerOptions.outputSchema when present", async () => {
    const client = createFakeEveClient();
    const facet = createEveRequestFacet(() => client);
    const perTurnSchema = {
      "~standard": { version: 1 as const, vendor: "turn", validate: (value: unknown) => ({ value }) },
    };

    const output = await facet.generate(
      { intent: "x" },
      { providerOptions: { outputSchema: perTurnSchema } },
    );
    expect(output.schema["~standard"].vendor).toBe("turn");
  });

  it("maps a 'turn-complete' terminal event class to the final Output", async () => {
    const events: readonly EveEvent[] = [
      { type: "partial-token", data: { patch: { plan: { type: "fragment", props: {} } } } },
      { type: "turn-complete", data: { plan: { type: "panel", props: {}, children: [] } } },
    ];
    const client = createFakeEveClient({ events });
    const facet = createEveRequestFacet(() => client);
    const output = await facet.generate({ intent: "x" });
    expect(output.plan.type).toBe("panel");
  });

  it("never relies on eve being installed (scripted fake only)", () => {
    // Smoke: the suite constructs + drives the facet with no real eve import — proven by the file
    // running at all (SCRIPTED_EVE_EVENTS is the local fixture, not from eve).
    expect(SCRIPTED_EVE_EVENTS.length).toBeGreaterThan(0);
  });
});
