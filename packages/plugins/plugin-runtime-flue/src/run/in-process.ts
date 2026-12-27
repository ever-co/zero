/**
 * @ever-zero/plugin-runtime-flue · run/in-process.ts — the DEFAULT in-process run leg.
 *
 * Role (044, FR-011/FR-012): import the staged + gated entry module via `@flue/runtime` and run ONE
 *   turn on pi-ai per request (`runOnce`/`streamOnce`), mapping the turn to Ever Zero `Output`/`Delta`
 *   through `map.ts`. `RuntimeHandle.kind === 'in-process'`. All tests run creds-free + Flue-free via
 *   a stubbed `runOnce`/`streamOnce`; the REAL `@flue/runtime` import path exists only behind the
 *   selected-and-installed boot path (FR-022 fails closed if absent). Output is born `Untrusted`.
 *
 * Implemented (T026). The facet IS an `AgentProvider` (the request-path facet of the 035 runtime).
 */

import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import { toPiInput, toOutputPayload, toDelta } from "../map.js";
import type { AgentProvider, Prompt, GenOpts, Output, Delta } from "@ever-zero/core";

/** A stubbable single-turn engine the in-process leg drives (the test fake / real Flue scripts this). */
export interface FlueInProcessEngine {
  runOnce(input: unknown): Promise<unknown>;
  streamOnce(input: unknown): AsyncIterable<unknown>;
}

/**
 * Build the in-process request-path facet (an `AgentProvider`) over a single-turn engine. `generate`
 * drives ONE `runOnce` and maps the result to a born-`Untrusted` Ever Zero `Output`; `stream` maps each
 * Flue stream event to a `Delta` (text → partial, tool → tool-call, done → final) and terminates in
 * exactly one `final`. The engine stays opaque (`unknown`) — no `@flue/*` type leaks here (NFR-003).
 */
export function makeInProcessFacet(engine: FlueInProcessEngine): AgentProvider {
  return {
    async generate(p: Prompt, o?: GenOpts): Promise<Output> {
      const turn = await engine.runOnce(toPiInput(p, o));
      return toOutputPayload(turn);
    },
    stream(p: Prompt, o?: GenOpts): AsyncIterable<Delta> {
      const input = toPiInput(p, o);
      const events = engine.streamOnce(input);
      return {
        async *[Symbol.asyncIterator](): AsyncGenerator<Delta> {
          for await (const event of events) {
            yield toDelta(event);
          }
        },
      };
    },
  };
}

/**
 * Build a LAZY in-process facet whose engine is resolved only when a request is actually issued
 * (mirrors @ever-zero/plugin-runtime-eve's `createEveRequestFacet(() => …)` thunk). The kernel's
 * `RuntimeRegistry` captures the facet by calling `requestFacet()` at BOOT, so the facet object itself
 * MUST construct without resolving the engine — the fail-closed FR-022 error (or a real engine load)
 * happens on the first `generate()`/`stream()` only. A booted-with-engine runtime behaves identically
 * to {@link makeInProcessFacet} (one in-process turn per call); additive.
 */
export function makeLazyInProcessFacet(resolve: () => FlueInProcessEngine): AgentProvider {
  return makeAsyncLazyInProcessFacet(async () => resolve());
}

/**
 * Build a LAZY in-process facet whose engine is resolved by an ASYNC thunk — the same boot-safe shape
 * as {@link makeLazyInProcessFacet}, but the resolver may `await` (e.g. {@link loadRealFlueEngine},
 * which dynamic-imports the staged entry module via `@flue/runtime`). The kernel captures the facet at
 * BOOT (calling `requestFacet()`), so neither `generate()` nor `stream()` resolves the engine until a
 * request is actually issued; the FR-022 fail-closed error (or a real engine load) happens then only.
 * Additive: {@link makeLazyInProcessFacet} delegates here with a trivially-resolved thunk.
 */
export function makeAsyncLazyInProcessFacet(
  resolve: () => Promise<FlueInProcessEngine>,
): AgentProvider {
  return {
    async generate(p: Prompt, o?: GenOpts): Promise<Output> {
      return makeInProcessFacet(await resolve()).generate(p, o);
    },
    stream(p: Prompt, o?: GenOpts): AsyncIterable<Delta> {
      return {
        async *[Symbol.asyncIterator](): AsyncGenerator<Delta> {
          // Resolve the engine lazily INSIDE iteration so `.stream()` itself never throws at boot.
          yield* makeInProcessFacet(await resolve()).stream(p, o);
        },
      };
    },
  };
}

// ----------------------------------------------------------------------------------------------------
// The REAL in-process engine (FR-011) — import the staged + gated entry module and run one Flue turn.
// ----------------------------------------------------------------------------------------------------

/** The narrow, structural surface of a Flue agent built by `createAgent(() => (...))` (NFR-003). */
interface FlueAgentLike {
  /** Run ONE turn and resolve the completed turn result (the pi-ai substrate drives it). */
  run?(input: unknown): Promise<unknown> | unknown;
  /** Stream ONE turn as an async iterable of turn events (text/tool/done). */
  stream?(input: unknown): AsyncIterable<unknown>;
}

/** The default entry module the transpile layer emits (`export default createAgent(...)`). */
interface FlueEntryModule {
  readonly default?: FlueAgentLike;
}

/**
 * Normalize a host-supplied entry specifier to a `file:` URL when it is a bare absolute path. The
 * staged Flue entry module is host-resolved at runtime (an absolute path or a `file:` URL), never a
 * build-time dependency; normalizing to a `file:` URL makes the dynamic import portable across OSes
 * and module runners. A bare package specifier / an already-`file:`/`http:` URL passes through. */
function toImportSpecifier(spec: string): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(spec)) return spec; // already a URL (file:, http:, node:, …)
  if (isAbsolute(spec)) return pathToFileURL(spec).href;
  return spec; // a bare package specifier (e.g. a node_modules entry)
}

/**
 * Structural guard for a `createAgent`-built default export exposing at least a `run` OR a `stream`.
 * The real `@flue/runtime` agent is opaque to core — no `@flue/*` type is imported (NFR-003); the
 * generated entry module carries the `@flue/runtime`(+`/node`) imports, so importing the module IS
 * how Flue is reached (Acceptance Scenario 6, FR-011). A module missing both methods is not usable.
 */
function isFlueAgent(value: unknown): value is FlueAgentLike {
  if (value === null || typeof value !== "object") return false;
  const a = value as FlueAgentLike;
  return typeof a.run === "function" || typeof a.stream === "function";
}

/**
 * Adapt a `createAgent`-built Flue agent to the {@link FlueInProcessEngine} the request-path facet
 * drives. `runOnce` delegates to the agent's `run` (or drains its `stream` to the terminal event when
 * only streaming is available); `streamOnce` delegates to `stream` (or wraps `run`'s single result as
 * a lone `done` event). One call = one Flue turn (FR-011/FR-012). The agent stays opaque (`unknown`).
 */
export function adaptFlueAgent(agent: FlueAgentLike): FlueInProcessEngine {
  return {
    async runOnce(input: unknown): Promise<unknown> {
      if (typeof agent.run === "function") return await agent.run(input);
      // Stream-only agent: drain to the LAST event (the terminal `done`/final turn result).
      let last: unknown = { type: "done", output: null };
      for await (const event of agent.stream!(input)) last = event;
      return last;
    },
    streamOnce(input: unknown): AsyncIterable<unknown> {
      if (typeof agent.stream === "function") return agent.stream(input);
      // Run-only agent: wrap the single result as a lone terminal `done` event.
      const run = agent.run!;
      return {
        async *[Symbol.asyncIterator](): AsyncGenerator<unknown> {
          yield { type: "done", output: await run(input) };
        },
      };
    },
  };
}

/**
 * Load the REAL in-process Flue engine by importing the staged + gated agent ENTRY module — the
 * module the transpile layer emitted, which itself imports `@flue/runtime`(+`/node`) and default-
 * exports `createAgent(() => (...))` (FR-011; Acceptance Scenario 6). This is the selected-and-
 * installed boot path: it runs ONLY when the Flue runtime is selected and `@flue/runtime` is present
 * (the `select` hook asserts that at boot), so a creds-free / Flue-free checkout NEVER reaches here.
 *
 * The specifier is a variable so the package typechecks with `@flue/runtime` absent (the entry module
 * is generated + resolved by the host, not a static dep of this package — NFR-003). A module missing a
 * usable `createAgent` default export FAILS LOUD (FR-022) rather than fabricating a turn.
 */
export async function loadRealFlueEngine(entryModuleSpecifier: string): Promise<FlueInProcessEngine> {
  // The entry module is host-resolved at runtime (an absolute path / file: URL), never a build-time
  // dep of this package; normalize to a portable `file:` URL and import it (`@vite-ignore` so a
  // bundler/test transform does not try to resolve the dynamic specifier at analysis time).
  const specifier = toImportSpecifier(entryModuleSpecifier);
  const mod = (await import(/* @vite-ignore */ specifier)) as FlueEntryModule;
  const agent = mod.default;
  if (!isFlueAgent(agent)) {
    throw new Error(
      "@ever-zero/plugin-runtime-flue: the staged Flue entry module " +
        `"${entryModuleSpecifier}" did not default-export a usable createAgent() agent ` +
        "(no `run`/`stream` method). The in-process leg imports the generated agent via " +
        "@flue/runtime and runs one turn per request (FR-011); it never fabricates a turn (FR-022).",
    );
  }
  return adaptFlueAgent(agent);
}
