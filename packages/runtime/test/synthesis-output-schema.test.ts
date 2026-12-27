/**
 * The runtime threads the kit Output schema into the Tier-2 AND Tier-3 AgentProvider calls.
 *
 * §007 (provider-ai-sdk) FR-004/FR-005/FR-013: every turn MUST end in a structured Output VALIDATED
 * against the kit's Standard Schema, so the real `@ever-zero/provider-ai-sdk` adapter normalizes a turn
 * through `toAgentTurn`, which REQUIRES `GenOpts.providerOptions.outputSchema` and THROWS the exact
 * message "provider-ai-sdk: missing kit outputSchema …" when it is absent. The deterministic creds-free
 * `OfflineAgent` shares that same validate boundary, so it throws identically.
 *
 * THE FINDING (verified on disk before this fix): the runtime's Tier-3 SYNTHESIS path
 * (`tier3-synthesis.ts` `synthesize`) passed NO `providerOptions` at all, and Tier-2 templateFill bound
 * `templateBody`/`grammar`/`templateId` but NOT `outputSchema`. So a real/offline AgentProvider threw
 * "missing kit outputSchema" inside `toAgentTurn` BEFORE any model call — `handle()` surfaced
 * `x-ever-error: generation-failed @ generate`. The fix threads the resolved kit schema (the SAME
 * Standard Schema the validate stage uses) onto BOTH tier calls as `providerOptions.outputSchema`.
 *
 * These tests drive `createRuntime().handle()` against a faithful in-test AgentProvider that REPRODUCES
 * the real adapter's precondition EXACTLY (the identical schema-presence check + throw) for both
 * `stream` (Tier-3) and `generate` (the Tier-2 heal-retry reach), and records the schema it received.
 * We assert the served request COMPLETES (200, served at Tier-3, no generation-failed) — proving the
 * runtime now threads the schema — and we PROVE the precondition is real (an un-threaded turn throws).
 * REAL code path through the actual generate stage + tier handlers; creds-free, no live model.
 *
 * FR-004.
 */

import { describe, it, expect } from "vitest";
import { createRuntime, RenderTier } from "../src/index.js";
import type {
  AgentProvider,
  ResolvedProviders,
  RenderPlan,
  RouteManifest,
} from "../src/index.js";
import { makeProviders, planFor } from "./fakes.js";

const manifest: RouteManifest = {
  version: "1",
  routes: [{ pattern: "/jobs", parameterized: false }],
};

/** A Standard Schema shape (`~standard`) the runtime narrows the threaded `outputSchema` to. */
interface StandardSchemaLike {
  "~standard": { version: number; vendor: string; validate(value: unknown): unknown };
}

/**
 * The EXACT precondition the real `@ever-zero/provider-ai-sdk` `toAgentTurn` enforces: a turn MUST carry a
 * kit `outputSchema` on `GenOpts.providerOptions`, or it throws "missing kit outputSchema". Embedded
 * here verbatim so the test asserts against the real adapter contract (the runtime cannot import the
 * adapter — the kernel resolves it at runtime, §75.3). Mirrors the CLI's same-gap test
 * (apps/cli/test/console/turn-loop-output-schema.test.ts).
 */
function requireOutputSchema(o: unknown): StandardSchemaLike {
  const providerOptions = (o as { providerOptions?: { outputSchema?: unknown } } | undefined)
    ?.providerOptions;
  const schema = providerOptions?.outputSchema as StandardSchemaLike | undefined;
  if (!schema || !schema["~standard"]) {
    throw new Error(
      "provider-ai-sdk: missing kit outputSchema (GenOpts.providerOptions.outputSchema) — the turn must end in a validated structured Output (FR-004/FR-013)",
    );
  }
  return schema;
}

/**
 * A faithful AgentProvider that REPRODUCES the real adapter's schema precondition on BOTH entry points
 * (`stream` for Tier-3 synthesis, `generate` for the Tier-2 heal-retry reach): it throws "missing kit
 * outputSchema" when no schema is threaded, and when one IS present it validates a candidate against it
 * (the validateOrRepair boundary) and yields/returns a schema-valid structured plan. Records every
 * schema it validated against so a test can assert the runtime actually threaded one — and counts calls.
 */
function schemaRequiringAgent(plan: RenderPlan): AgentProvider & {
  schemasSeen: StandardSchemaLike[];
  streamCalls: number;
  generateCalls: number;
} {
  const schemasSeen: StandardSchemaLike[] = [];
  let streamCalls = 0;
  let generateCalls = 0;

  function planAgainst(schema: StandardSchemaLike): RenderPlan {
    schemasSeen.push(schema);
    // Validate a permissive candidate against the threaded schema (the offline provider's boundary).
    // The runtime's DEFAULT_RENDER_KIT_SCHEMA requires a `type`-bearing object node; the plan's IR is
    // exactly such a node, so we validate the plan's IR to prove the threaded schema is the kit's.
    const result = schema["~standard"].validate(plan.ir);
    if (result instanceof Promise) throw new Error("sync schema expected in this test");
    if (result && typeof result === "object" && "issues" in result && (result as { issues?: unknown }).issues) {
      throw new Error("offline synthesis failed validation against the threaded kit schema");
    }
    return plan;
  }

  return {
    schemasSeen,
    get streamCalls() {
      return streamCalls;
    },
    get generateCalls() {
      return generateCalls;
    },
    async generate(_p: unknown, o?: unknown): Promise<never> {
      generateCalls += 1;
      return planAgainst(requireOutputSchema(o)) as unknown as never;
    },
    async *stream(_p: unknown, o?: unknown): AsyncIterable<never> {
      streamCalls += 1;
      const schema = requireOutputSchema(o); // THROWS here if the runtime failed to thread the schema.
      const finalPlan = planAgainst(schema);
      yield "<main>" as unknown as never; // a byte delta (low-TTFB)
      yield finalPlan as unknown as never; // the terminal structured plan (ir-bearing)
    },
  };
}

describe("the runtime threads the kit outputSchema into the synthesis AgentProvider call (FR-004/FR-013)", () => {
  it("a Tier-3 synthesis miss COMPLETES against a real-adapter-contract provider (no 'missing kit outputSchema')", async () => {
    const agent = schemaRequiringAgent(planFor("jobs-page"));
    const providers: ResolvedProviders = makeProviders({ agent });
    // Heal loop is creds-free-default ON; leave it as-is so the WHOLE Tier-3 path (synthesis + heal seams)
    // runs through the real generate stage. No config.validate.kitSchema → the runtime injects its
    // DEFAULT_RENDER_KIT_SCHEMA, which is what must reach the provider as providerOptions.outputSchema.
    const runtime = createRuntime(providers, { manifest });

    const res = await runtime.handle(new Request("https://site.local/jobs?team=robotics"));

    // Before the fix this was a 5xx-style generation-failed (the adapter threw in toAgentTurn before any
    // model call). Now the schema is threaded, so the synthesis turn validates + completes.
    expect(res.headers.get("x-ever-error")).toBeNull();
    expect(res.status).toBe(200);
    expect(res.headers.get("x-ever-tier")).toBe(String(RenderTier.Synthesis));
    expect(res.headers.get("x-ever-cache")).toBe("miss");

    // The provider's stream ran (the ONE Tier-3 model call) and it validated against a REAL threaded
    // schema — the runtime met the adapter's precondition.
    expect(agent.streamCalls).toBe(1);
    expect(agent.schemasSeen.length).toBeGreaterThanOrEqual(1);
    expect(agent.schemasSeen[0]!["~standard"].version).toBe(1);
  });

  it("the threaded schema is the runtime's resolved kit schema (the same Standard Schema the validate stage uses)", async () => {
    // Pin a DISTINCT kit schema via config.validate.kitSchema and assert THAT exact object reaches the
    // provider — proving the runtime threads the resolved schema, not some unrelated default.
    const validatedValues: unknown[] = [];
    const pinnedSchema: StandardSchemaLike = {
      "~standard": {
        version: 1,
        vendor: "test-kit-od6",
        validate(value: unknown) {
          validatedValues.push(value);
          return { value }; // accept everything (permissive) so synthesis converges
        },
      },
    };
    const agent = schemaRequiringAgent(planFor("jobs-page"));
    const providers: ResolvedProviders = makeProviders({ agent });
    const runtime = createRuntime(providers, {
      manifest,
      validate: { kitSchema: pinnedSchema as never },
    });

    const res = await runtime.handle(new Request("https://site.local/jobs?team=robotics"));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-ever-error")).toBeNull();
    // The EXACT pinned schema object reached the provider through providerOptions.outputSchema.
    expect(agent.schemasSeen[0]).toBe(pinnedSchema);
    // And it was actually exercised by the provider's validate boundary.
    expect(validatedValues.length).toBeGreaterThanOrEqual(1);
  });

  it("PROVES the precondition is real: the SAME provider driven WITHOUT a threaded schema throws the adapter error", async () => {
    const agent = schemaRequiringAgent(planFor("x"));
    // Direct-drive the provider's stream with no providerOptions — reproduces the historical throw,
    // demonstrating the test agent genuinely enforces the contract the runtime now satisfies.
    await expect(async () => {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      for await (const _ of agent.stream({} as never, { seed: 1 } as never)) {
        // drain
      }
    }).rejects.toThrow(/missing kit outputSchema/);
    // And `generate` (the Tier-2 heal-retry reach) enforces it identically.
    await expect(agent.generate({} as never, { seed: 1 } as never)).rejects.toThrow(
      /missing kit outputSchema/,
    );
  });
});
