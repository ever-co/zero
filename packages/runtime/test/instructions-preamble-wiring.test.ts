/**
 * The runtime folds the 041 INSTRUCTION LAYER into the live agent prompt (041-agent-instructions;
 * FR-007/FR-014; default-on-but-zero-cost). @ever-zero/runtime · test/instructions-preamble-wiring.test.ts
 *
 * Spec 041 root cause: `assembleInstructionLayer` was fully parsed/tested but had NO production caller,
 * so SOUL.md/RULES.md/AGENTS.md/.ever/instructions.md never reached the running Agent's prompt. The
 * fix threads an assembled {@link InstructionPreamble} from `createRuntime` config.instructions through
 * the generate stage onto the AgentProvider call as `providerOptions.instructionPreamble`.
 *
 * These tests drive the REAL `createRuntime().handle()` against a faithful in-test AgentProvider that
 * records the `providerOptions` it received on BOTH tier entry points, and assert:
 *   - WITH `config.instructions.preamble` set, the synthesis call carries the EXACT preamble (FR-014);
 *   - WITHOUT it (no `instructions` block), the call carries NO `instructionPreamble` — byte-identical
 *     to before, the greenfield ZERO-COST case (FR-010);
 *   - an `instructions: { enabled: false }` or an EMPTY-text preamble is treated as ABSENT (FR-010);
 *   - the layout+readBody form assembles a non-empty preamble from a recognized SOUL.md and threads it.
 *
 * Creds-free, no live model. REAL generate stage + tier handlers.
 */

import { describe, it, expect } from "vitest";
import { createRuntime } from "../src/index.js";
import type {
  AgentProvider,
  InstructionPreamble,
  ProjectLayout,
  RenderPlan,
  ResolvedProviders,
  RouteManifest,
} from "../src/index.js";
import { makeProviders, planFor } from "./fakes.js";

const manifest: RouteManifest = {
  version: "1",
  routes: [{ pattern: "/jobs", parameterized: false }],
};

/** A Standard Schema the in-test provider validates a candidate against (mirrors the kit boundary). */
interface StandardSchemaLike {
  "~standard": { version: number; vendor: string; validate(value: unknown): unknown };
}

/** Pull the kit outputSchema the runtime threads (the provider needs it to complete a turn). */
function requireOutputSchema(o: unknown): StandardSchemaLike {
  const schema = (o as { providerOptions?: { outputSchema?: unknown } } | undefined)?.providerOptions
    ?.outputSchema as StandardSchemaLike | undefined;
  if (!schema || !schema["~standard"]) throw new Error("missing kit outputSchema");
  return schema;
}

/** Read the threaded 041 instruction-layer preamble off the turn's providerOptions (or undefined). */
function readPreamble(o: unknown): InstructionPreamble | undefined {
  return (o as { providerOptions?: { instructionPreamble?: InstructionPreamble } } | undefined)
    ?.providerOptions?.instructionPreamble;
}

/**
 * A faithful AgentProvider that records the providerOptions of every turn (so a test can assert the
 * runtime threaded — or omitted — the instruction-layer preamble) and yields a schema-valid plan.
 */
function recordingAgent(plan: RenderPlan): AgentProvider & {
  seen: Array<InstructionPreamble | undefined>;
} {
  const seen: Array<InstructionPreamble | undefined> = [];
  return {
    seen,
    async generate(_p: unknown, o?: unknown): Promise<never> {
      seen.push(readPreamble(o));
      requireOutputSchema(o);
      return plan as unknown as never;
    },
    async *stream(_p: unknown, o?: unknown): AsyncIterable<never> {
      seen.push(readPreamble(o));
      requireOutputSchema(o);
      yield "<main>" as unknown as never;
      yield plan as unknown as never;
    },
  };
}

const PREAMBLE: InstructionPreamble = Object.freeze({
  text: "I am a calm, concise agent. Always cite a source.",
  parts: Object.freeze([]),
  contentHash: "deadbeef",
}) as unknown as InstructionPreamble;

describe("041 · the runtime threads the instruction-layer preamble onto the live agent call (FR-014)", () => {
  it("WITH config.instructions.preamble: the synthesis call carries the EXACT preamble", async () => {
    const agent = recordingAgent(planFor("jobs-page"));
    const providers: ResolvedProviders = makeProviders({ agent });
    const runtime = createRuntime(providers, { manifest, instructions: { preamble: PREAMBLE } });

    const res = await runtime.handle(new Request("https://site.local/jobs?team=robotics"));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-ever-error")).toBeNull();

    const threaded = agent.seen.find((p) => p !== undefined);
    expect(threaded).toBe(PREAMBLE);
    expect(threaded?.contentHash).toBe("deadbeef");
  });

  it("WITHOUT an instructions block: NO preamble is threaded (zero-cost, FR-010)", async () => {
    const agent = recordingAgent(planFor("jobs-page"));
    const providers: ResolvedProviders = makeProviders({ agent });
    const runtime = createRuntime(providers, { manifest }); // no `instructions`

    const res = await runtime.handle(new Request("https://site.local/jobs?team=robotics"));
    expect(res.status).toBe(200);
    expect(agent.seen.length).toBeGreaterThanOrEqual(1);
    expect(agent.seen.every((p) => p === undefined)).toBe(true);
  });

  it("an EMPTY-text preamble is treated as ABSENT (zero-cost, FR-010)", async () => {
    const agent = recordingAgent(planFor("jobs-page"));
    const providers: ResolvedProviders = makeProviders({ agent });
    const empty = { text: "   \n", parts: [], contentHash: "00000000" } as unknown as InstructionPreamble;
    const runtime = createRuntime(providers, { manifest, instructions: { preamble: empty } });

    const res = await runtime.handle(new Request("https://site.local/jobs?team=robotics"));
    expect(res.status).toBe(200);
    expect(agent.seen.every((p) => p === undefined)).toBe(true);
  });

  it("instructions.enabled === false skips the layer entirely even when a preamble is supplied", async () => {
    const agent = recordingAgent(planFor("jobs-page"));
    const providers: ResolvedProviders = makeProviders({ agent });
    const runtime = createRuntime(providers, {
      manifest,
      instructions: { enabled: false, preamble: PREAMBLE },
    });

    const res = await runtime.handle(new Request("https://site.local/jobs?team=robotics"));
    expect(res.status).toBe(200);
    expect(agent.seen.every((p) => p === undefined)).toBe(true);
  });

  it("the layout+readBody form assembles a non-empty preamble from a recognized SOUL.md and threads it", async () => {
    const agent = recordingAgent(planFor("jobs-page"));
    const providers: ResolvedProviders = makeProviders({ agent });
    // A minimal ProjectLayout that locates the identity concept at a root SOUL.md (036 seam shape).
    const layout: ProjectLayout = {
      root: "/repo",
      conventions: Object.freeze(["repo-root"]) as never,
      locate(concept) {
        if (concept !== "instructions") return [];
        return [{ concept: "instructions", convention: "repo-root", paths: ["SOUL.md"], source: "detected" }] as never;
      },
    } as unknown as ProjectLayout;
    const readBody = (path: string) => async (): Promise<string> =>
      path === "SOUL.md" ? "I am a meticulous hiring agent.\n" : "";
    const runtime = createRuntime(providers, { manifest, instructions: { layout, readBody } });

    const res = await runtime.handle(new Request("https://site.local/jobs?team=robotics"));
    expect(res.status).toBe(200);
    // The async assembly resolves at boot; by the time handle() reaches generate it is threaded.
    const threaded = agent.seen.find((p) => p !== undefined);
    expect(threaded).toBeDefined();
    expect(threaded!.text).toContain("meticulous hiring agent");
    expect(threaded!.contentHash).toMatch(/\S/);
  });

  it("the instruction preamble is threaded on the FIRST render even when readBody resolves asynchronously (FR-008 determinism)", async () => {
    // FR-008 root cause: createRuntime() is synchronous and used to FIRE-AND-FORGET the layout+readBody
    // assembly (`void assemble().then(p => holder = p)`), returning before the promise settled. A request
    // dispatched in that window read the holder as `undefined` and SILENTLY DROPPED the authored identity
    // from the FIRST render. This test forces that window: `readBody` resolves only after SEVERAL awaited
    // ticks, and handle() is dispatched IMMEDIATELY after createRuntime() with no intervening await. It
    // FAILS against the fire-and-forget wiring (the first render sees no preamble) and PASSES once the
    // generate stage AWAITS the assembly before building the first prompt.
    const agent = recordingAgent(planFor("jobs-page"));
    const providers: ResolvedProviders = makeProviders({ agent });
    const layout: ProjectLayout = {
      root: "/repo",
      conventions: Object.freeze(["repo-root"]) as never,
      locate(concept) {
        if (concept !== "instructions") return [];
        return [{ concept: "instructions", convention: "repo-root", paths: ["SOUL.md"], source: "detected" }] as never;
      },
    } as unknown as ProjectLayout;
    // A readBody whose promise settles only after a chain of awaited microtask/macrotask ticks — the
    // window in which a fire-and-forget assembly has not yet populated the holder.
    const slowReadBody = (path: string) => async (): Promise<string> => {
      for (let i = 0; i < 5; i++) await Promise.resolve();
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      return path === "SOUL.md" ? "I am a meticulous, source-citing hiring agent.\n" : "";
    };
    const runtime = createRuntime(providers, { manifest, instructions: { layout, readBody: slowReadBody } });

    // Dispatch the FIRST render IMMEDIATELY — no `await` between construction and handle() — so the
    // request enters the pipeline while the async assembly is still in flight.
    const res = await runtime.handle(new Request("https://site.local/jobs?team=robotics"));
    expect(res.status).toBe(200);

    const threaded = agent.seen.find((p) => p !== undefined);
    expect(threaded).toBeDefined();
    expect(threaded!.text).toContain("meticulous, source-citing hiring agent");
    expect(threaded!.contentHash).toMatch(/\S/);
  });
});
