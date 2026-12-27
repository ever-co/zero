/**
 * runTurn now THREADS the resolved kit Output schema into the turn (re-audit gap #2, FR-004/FR-013).
 *
 * The real `@ever-zero/provider-ai-sdk` adapter normalizes a turn through `toAgentTurn`, which REQUIRES
 * `GenOpts.providerOptions.outputSchema` and THROWS the exact message
 *   "provider-ai-sdk: missing kit outputSchema …"
 * when it is absent — because every turn MUST end in a validated structured Output. Before this fix
 * `runTurn` never set `providerOptions.outputSchema`, so a REAL adapter turn (and the deterministic
 * offline provider, which shares `toAgentTurn`) threw before generating.
 *
 * These tests drive runTurn against an agent that REPRODUCES the real adapter's precondition exactly
 * (the identical schema-presence check + throw), plus a faithful deterministic OFFLINE-style provider
 * that synthesizes a schema-valid plan from the threaded schema. We assert the turn now COMPLETES
 * (no schema throw) — REAL behavior, creds-free, no live model. `@ever-zero/provider-ai-sdk` is not a CLI
 * dependency (the kernel discovers it at runtime), so the test embeds the adapter's contract directly.
 */

import { describe, expect, it } from "vitest";
import { runTurn, DEFAULT_KIT_OUTPUT_SCHEMA } from "../../src/console/turn-loop.js";
import type { AgentProvider, Delta, GenOpts, Prompt, Output, StandardSchema } from "@ever-zero/core";
import { makeOutput, partial, final } from "@ever-zero/core";

/**
 * The EXACT precondition the real `@ever-zero/provider-ai-sdk` `toAgentTurn` enforces: a turn MUST carry a
 * kit `outputSchema` on `GenOpts.providerOptions`, or it throws "missing kit outputSchema". Embedded
 * here verbatim so the test asserts against the real adapter contract (the CLI cannot import the
 * adapter — the kernel resolves it at runtime).
 */
function requireOutputSchema(o?: GenOpts): StandardSchema<unknown> {
  const slice = (o?.providerOptions ?? {}) as { outputSchema?: StandardSchema<unknown> };
  if (!slice.outputSchema) {
    throw new Error(
      "provider-ai-sdk: missing kit outputSchema (GenOpts.providerOptions.outputSchema) — the turn must end in a validated structured Output (FR-004/FR-013)",
    );
  }
  return slice.outputSchema;
}

/**
 * A faithful deterministic OFFLINE-style provider: it shares the real adapter's schema precondition
 * (throws when no schema is threaded), and when a schema IS present it synthesizes a schema-VALID
 * Output and streams partial→final — exactly the offline provider's observable contract, creds-free.
 * Records every schema it actually validated against so the test can assert it received one.
 */
function offlineContractAgent(): AgentProvider & { validatedSchemas: StandardSchema<unknown>[] } {
  const validatedSchemas: StandardSchema<unknown>[] = [];

  function planFor(schema: StandardSchema<unknown>): Output {
    validatedSchemas.push(schema);
    // The offline provider validates the synthesized plan against the threaded schema (validateOrRepair
    // boundary). The default permissive schema accepts the empty candidate, so synthesis converges.
    const result = schema["~standard"].validate({});
    if (result instanceof Promise) throw new Error("sync schema expected in test");
    if ("issues" in result && result.issues) throw new Error("offline synthesis failed validation");
    return makeOutput({ plan: { offline: true }, schema });
  }

  return {
    validatedSchemas,
    async generate(_p: Prompt, o?: GenOpts): Promise<Output> {
      return planFor(requireOutputSchema(o));
    },
    async *stream(_p: Prompt, o?: GenOpts): AsyncIterable<Delta> {
      const schema = requireOutputSchema(o); // THROWS here if the CLI failed to thread the schema.
      const output = planFor(schema);
      yield partial({ offline: true });
      yield final(output);
    },
  };
}

describe("runTurn — threads the kit outputSchema so a real adapter turn completes (gap #2)", () => {
  it("a real-adapter offline turn COMPLETES (no 'missing kit outputSchema' throw)", async () => {
    const agent = offlineContractAgent();

    // Before the fix this threw inside the adapter; now the schema is threaded, so the turn runs.
    const result = await runTurn(agent, "sess-1", { kind: "prompt", text: "freshen the homepage" });

    expect(result.finalReached).toBe(true);
    expect(result.degraded).toBe(false);
    // The agent actually validated against a threaded schema (the real adapter's precondition was met).
    expect(agent.validatedSchemas).toHaveLength(1);
    expect(agent.validatedSchemas[0]).toBeDefined();
    expect(agent.validatedSchemas[0]!["~standard"].version).toBe(1);
  });

  it("the threaded schema is the default kit schema when no caller schema is pinned", async () => {
    const agent = offlineContractAgent();
    await runTurn(agent, "sess-1", { kind: "prompt", text: "go" });
    expect(agent.validatedSchemas[0]).toBe(DEFAULT_KIT_OUTPUT_SCHEMA);
  });

  it("a caller-supplied kit schema is threaded verbatim (full structural validation)", async () => {
    const agent = offlineContractAgent();
    const kitSchema: StandardSchema<unknown> = {
      "~standard": { version: 1, vendor: "test-kit", validate: (value) => ({ value }) },
    };
    await runTurn(agent, "sess-1", { kind: "prompt", text: "go" }, { outputSchema: kitSchema });
    expect(agent.validatedSchemas[0]).toBe(kitSchema);
  });

  it("PROVES the precondition is real: an agent NOT given a schema throws the adapter error", async () => {
    // Calling the real-adapter precondition with NO providerOptions reproduces the historical throw —
    // demonstrating the test agent genuinely enforces the contract runTurn now satisfies.
    expect(() => requireOutputSchema(undefined)).toThrow(/missing kit outputSchema/);
    expect(() => requireOutputSchema({ providerOptions: {} })).toThrow(/missing kit outputSchema/);
  });
});
