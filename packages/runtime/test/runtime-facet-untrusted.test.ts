/**
 * T029 (035-runtime-provider) — render `Output` flowing from the ACTIVE RUNTIME's request-path facet
 * stays subject to the runtime's faithfulness/validate gate; the seam adds NO trusted/bypass path.
 *
 * The runtime treats agent output as UNTRUSTED until the gate clears it (Principle 6, FR-014): the
 * validate stage drops a claim whose provenance URI is NOT in the grounding snapshot. This proves the
 * 035 facet-from-runtime seam (T027) routes output through the SAME gate as the bare `providers.agent`
 * path — a runtime cannot smuggle ungrounded content past the gate by supplying the facet.
 *
 * Method: an active-runtime facet whose agent cites a FABRICATED provenance URI (never returned by the
 * fake grounding) plus a grounded one. A green test = the served body contains the grounded fact but
 * NOT the fabricated marker (the gate stripped it), identical to the `providers.agent` path.
 *
 * Grounding: docs/specs/035-runtime-provider/{spec.md FR-014, tasks.md T008/T029}; Constitution P6.
 */

import { describe, it, expect } from "vitest";
import type { AgentProvider, RuntimeProvider, RuntimeHandle } from "@ever-zero/core";
import {
  createRuntime,
  type Audience,
  type Projection,
  type RenderEngine,
  type RenderPlan,
  type ResolvedProviders,
  type RouteManifest,
} from "../src/index.js";
import { makeProviders, makeFakeGrounding, streamToString } from "./fakes.js";

/**
 * A render engine that serializes the plan's SURVIVING provenance URIs into the body, so the
 * faithfulness gate's effect on output (a stripped fabricated URI) is directly observable. The gate
 * filters `plan.provenance`; this engine reflects exactly what crossed it.
 */
function provenanceEchoEngine(): RenderEngine {
  return {
    kitVersion: "kit-1",
    project(plan: RenderPlan, audience: Audience): Projection {
      const uris = plan.provenance.map((p) => p.uri).join(",");
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new TextEncoder().encode(`audience=${audience};provenance=${uris}`));
          c.close();
        },
      });
      return { body, contentType: "text/html; charset=utf-8" };
    },
  };
}

const MANIFEST: RouteManifest = { version: "1", routes: [{ pattern: "/", parameterized: false }] };
const URL = "https://acme.local/";

const GROUNDED_URI = "datarepo:facts/fact-1.md";
const FABRICATED_MARKER = "INVENTED-BY-RUNTIME";
const FABRICATED_URI = `datarepo:facts/${FABRICATED_MARKER}.md`;

/** A plan citing one GROUNDED provenance + one FABRICATED one (the gate must strip the latter). */
function planCitingFabrication(): RenderPlan {
  return {
    ir: {
      type: "Page",
      props: { label: "home" },
      children: [
        { type: "Prose", props: { text: "grounded fact body" } },
        // The fabricated marker rides in a prop; its provenance is the fabricated URI below.
        { type: "Prose", props: { text: FABRICATED_MARKER } },
      ],
    },
    provenance: [
      { uri: GROUNDED_URI, kind: "collection" },
      { uri: FABRICATED_URI, kind: "collection" }, // NOT in the grounding snapshot → stripped
    ],
    links: [],
  };
}

/** A facet AgentProvider that streams the fabrication-citing plan as its terminal item. */
function fabricatingFacet(): AgentProvider {
  const plan = planCitingFabrication();
  return {
    async generate() {
      return plan as unknown as never;
    },
    async *stream() {
      yield "<main>" as unknown as never;
      yield plan as unknown as never;
    },
  };
}

describe("T029 · active-runtime output stays subject to the gate (no bypass path)", () => {
  it("strips a fabricated provenance from the active-runtime facet (untrusted until the gate clears)", async () => {
    const facet = fabricatingFacet();
    const guest: RuntimeProvider = {
      capabilities: {
        request: true,
        sessions: { provided: false },
        channels: { provided: false },
        schedules: { provided: false },
      },
      async boot(): Promise<RuntimeHandle> {
        return { kind: "in-process" };
      },
      async attach(): Promise<void> {},
      async teardown(): Promise<void> {},
      requestFacet(): AgentProvider {
        return facet;
      },
    };
    const handle = await guest.boot({ options: {}, secret: () => undefined });

    // Grounding returns ONLY the grounded URI, so the fabricated URI is not in the snapshot.
    const providers: ResolvedProviders = makeProviders({
      grounding: makeFakeGrounding({ sources: [{ uri: GROUNDED_URI, kind: "collection" }] }),
      render: provenanceEchoEngine(),
      runtime: { provider: guest, handle },
    });
    const runtime = createRuntime(providers, { manifest: MANIFEST });

    const res = await runtime.handle(new Request(URL, { headers: { accept: "text/html" } }));
    expect(res.status).toBe(200);
    const body = await streamToString(res.body);

    // The grounded provenance survives; the fabricated URI is STRIPPED by the faithfulness gate —
    // the active-runtime facet's output crossed the SAME gate (the seam added no trusted/bypass path).
    expect(body).toContain(GROUNDED_URI);
    expect(body).not.toContain(FABRICATED_MARKER);
  });
});
