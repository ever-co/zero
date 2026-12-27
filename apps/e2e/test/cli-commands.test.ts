/**
 * @ever-zero/e2e — the realized command shells (contracts/cli.md §76.1): `0 e2e run` + `0 eval`.
 *
 * These were `TODO(M4)` no-op stubs; they NOW do the real argv → typed-flags → runner → render →
 * exit wiring over the pure `e2eRun` / `evalRun` runners. This suite drives the WHOLE wrapper through
 * a fake {@link CommandIo} (spies for `log`/`exit`/`resolveAgent`) so it asserts, creds-free and
 * WITHOUT ever calling the real `process.exit`:
 *   - the CORRECT runner is invoked (the trajectory shell consumes the resolved agent's real stream
 *     AND fires the artifact-boundary render-eval once; the eval shell consults render-eval only and
 *     never touches a trajectory agent);
 *   - the structured result is RENDERED to `io.log` (a VERDICT line + the per-layer summary);
 *   - the process exit reflects `outcome.exitCode` EXACTLY — cross-checked against calling the pure
 *     runner directly with the same flags/deps;
 *   - argv parses into the runners' typed flag shapes (the `parseE2eRunArgv`/`parseEvalArgv` seam);
 *   - the default offline agent grades a NO-KEY run (no model/network/credential).
 *
 * Everything external is FAKE: a canned `AgentProvider` stream (no live model, NFR-007) and a spy
 * `RenderEvalEntry` (the injected `@ever-zero/eval` seam). Real ephemeral sandboxes are opened from the
 * package's own fixtures, exactly as `cli-handoff.test.ts` does.
 */

import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import type { AgentProvider, Delta, Output } from "@ever-zero/core";

import {
  e2eRun,
  evalRun,
  offlineCliAgent,
  parseE2eRunArgv,
  parseEvalArgv,
  renderE2eOutcome,
  renderEvalOutcome,
  runEvalCommand,
  runTrajectoryCommand,
  toCommandContext,
  type CliOutcome,
  type CommandIo,
  type CommandRuntimeContext,
} from "../src/cli.js";
import { alwaysFailEntry, alwaysPassEntry, type RenderEvalEntry } from "../src/handoff.js";
import { tasksRoot } from "../src/tasks.js";
import type { RenderEvalVerdict } from "../src/runner.js";
import type { TrajectoryResult } from "../src/schemas.js";

// ── Fakes (mirroring cli-handoff.test.ts so the seams match) ───────────────────────────────────
const fakeOutput = { plan: { type: "Doc", props: {} } } as unknown as Output;

/** An AgentProvider whose `stream` we can spy on; emits one terminal `final` (no real model). */
function fakeAgent(): AgentProvider {
  return {
    generate: vi.fn(async () => fakeOutput),
    stream: vi.fn(function (): AsyncIterable<Delta> {
      return (async function* () {
        yield { kind: "final", output: fakeOutput };
      })();
    }),
  };
}

/** A render-eval entry whose verdict we control + can spy on (the injected `@ever-zero/eval` seam). */
function fakeRenderEval(pass: boolean): RenderEvalEntry & {
  evaluateSandbox: ReturnType<typeof vi.fn>;
} {
  return { evaluateSandbox: vi.fn(async () => ({ pass })) };
}

/** A fake {@link CommandIo} recording every logged line + the captured exit code (never exits for real). */
function fakeIo(agent?: AgentProvider): CommandIo & {
  lines: string[];
  exitCode: (0 | 1) | undefined;
  resolveAgent: ReturnType<typeof vi.fn>;
} {
  const state = {
    lines: [] as string[],
    exitCode: undefined as (0 | 1) | undefined,
    log: (line: string) => {
      state.lines.push(line);
    },
    exit: (code: 0 | 1) => {
      // Capture the exit code instead of killing the process (the binding test requirement).
      state.exitCode = code;
    },
    resolveAgent: vi.fn((ctx: CommandRuntimeContext) => agent ?? ctx.agent ?? offlineCliAgent),
  };
  return state;
}

const CONTACT_TASK = join(tasksRoot(), "add-contact-form.yaml");

// ─────────────────────────────────────────────────────────────────────────────────────────────
describe("toCommandContext — normalizes the loose CommandContribution.run args", () => {
  it("treats a bare string[] as the argv", () => {
    expect(toCommandContext(["--corpus", "--threshold", "0.9"])).toEqual({
      argv: ["--corpus", "--threshold", "0.9"],
    });
  });

  it("unwraps a leading string[] arg as the argv", () => {
    expect(toCommandContext([["--gate"]])).toEqual({ argv: ["--gate"] });
  });

  it("passes a context object straight through (the @ever-zero/plugin-ui shape)", () => {
    const agent = fakeAgent();
    const ctx = { argv: ["x.yaml"], agent };
    expect(toCommandContext([ctx])).toBe(ctx);
  });

  it("yields an empty context for a non-argv, non-object arg", () => {
    expect(toCommandContext([42])).toEqual({});
    expect(toCommandContext([])).toEqual({ argv: [] });
  });
});

describe("parseE2eRunArgv — argv → E2eRunFlags (contracts/cli.md)", () => {
  it("reads the positional <task.yaml> plus --seed / --keep-sandbox", () => {
    expect(parseE2eRunArgv(["tasks/add-contact-form.yaml", "--seed", "42", "--keep-sandbox"])).toEqual({
      taskFile: "tasks/add-contact-form.yaml",
      seed: 42,
      keepSandbox: true,
    });
  });

  it("reads --corpus + a --threshold override (no positional)", () => {
    expect(parseE2eRunArgv(["--corpus", "--threshold", "0.75"])).toEqual({
      corpus: true,
      threshold: 0.75,
    });
  });

  it("drops a non-numeric --threshold so the schema rejects loudly rather than silently becoming 0", () => {
    expect(parseE2eRunArgv(["--corpus", "--threshold", "abc"])).toEqual({ corpus: true });
  });

  it("an empty argv is an empty flags object", () => {
    expect(parseE2eRunArgv([])).toEqual({});
  });
});

describe("parseEvalArgv — argv → EvalFlags (contracts/cli.md)", () => {
  it("reads --corpus <dir>, --route, --migration, --update-golden, --gate", () => {
    expect(
      parseEvalArgv([".ever/evals", "--corpus", "evals/dir", "--route", "/contact", "--migration", "--update-golden", "--gate"]),
    ).toEqual({
      corpus: "evals/dir",
      route: "/contact",
      migration: true,
      updateGolden: true,
      gate: true,
    });
  });

  it("an empty argv is an empty flags object", () => {
    expect(parseEvalArgv([])).toEqual({});
  });
});

describe("offlineCliAgent — the creds-free default agent (NFR-007, no model called)", () => {
  it("streams exactly one terminal `final` and emits no tool-call deltas", async () => {
    const deltas: Delta[] = [];
    for await (const d of offlineCliAgent.stream("add a contact form")) deltas.push(d);
    expect(deltas).toHaveLength(1);
    expect(deltas[0]!.kind).toBe("final");
    // generate() resolves the same Output kind (the contract's equivalence, FR-003).
    const out = await offlineCliAgent.generate("add a contact form");
    expect(out).toBeTruthy();
  });
});

describe("runTrajectoryCommand — the `0 e2e run` shell drives e2eRun then renders + exits", () => {
  it("single task: consumes the resolved agent's real stream, fires render-eval once, exits 0, renders a VERDICT", async () => {
    const agent = fakeAgent();
    const render = fakeRenderEval(true);
    const io = fakeIo(agent);

    await runTrajectoryCommand([{ argv: [CONTACT_TASK], renderEval: render }], io);

    // The CORRECT runner ran: the trajectory recorder consumed the agent's REAL stream...
    expect(agent.stream).toHaveBeenCalledTimes(1);
    // ...and the single artifact-boundary handoff fired exactly once (FR-013/014).
    expect(render.evaluateSandbox).toHaveBeenCalledTimes(1);
    // The agent was resolved through the IO seam (the swappable field).
    expect(io.resolveAgent).toHaveBeenCalledTimes(1);

    // The exit code reflects the pure runner's outcome EXACTLY (cross-checked below), not a real exit.
    expect(io.exitCode).toBe(0);

    // The structured result was RENDERED.
    const text = io.lines.join("\n");
    expect(text).toMatch(/VERDICT\s+PASS/);
    expect(text).toMatch(/render-eval\s+PASS/);
    expect(text).toMatch(/budget\s+PASS/);
  });

  it("exit code mirrors outcome.exitCode: render-eval FAIL ⇒ exit 1 (PASS_REQUIRES_BOTH)", async () => {
    const io = fakeIo(fakeAgent());
    await runTrajectoryCommand([{ argv: [CONTACT_TASK], renderEval: alwaysFailEntry }], io);

    // Cross-check: the pure runner returns exit 1 for the same flags/deps, and the shell forwarded it.
    const direct = await e2eRun(
      { taskFile: CONTACT_TASK },
      { agent: fakeAgent(), renderEval: alwaysFailEntry },
    );
    expect(direct.exitCode).toBe(1);
    expect(io.exitCode).toBe(1);
    expect(io.lines.join("\n")).toMatch(/VERDICT\s+FAIL/);
  });

  it("--corpus: parses argv, runs every case, renders the pass-rate rollup, exits on the gate", async () => {
    const render = fakeRenderEval(true);
    const io = fakeIo(fakeAgent());

    await runTrajectoryCommand([{ argv: ["--corpus"], renderEval: render }], io);

    expect(io.exitCode).toBe(0);
    const text = io.lines.join("\n");
    expect(text).toMatch(/e2e corpus:/);
    expect(text).toMatch(/pass-rate \d+\/\d+ = 1\.00/);
    // The boundary fired once per corpus case (≥ the two worked-example tasks).
    expect(render.evaluateSandbox.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it("CREDS-FREE: with NO agent wired, the offline agent grades a passing run (exit 0)", async () => {
    // No agent passed to fakeIo, and the context carries none ⇒ resolveAgent falls back to offlineCliAgent.
    const io = fakeIo();
    await runTrajectoryCommand([{ argv: [CONTACT_TASK] }], io);
    // alwaysPassEntry is the default render-eval (dry run) ⇒ budget(0 actuals) AND render pass ⇒ exit 0.
    expect(io.exitCode).toBe(0);
    expect(io.lines.join("\n")).toMatch(/VERDICT\s+PASS/);
  });

  it("uses the default IO (real console.log) without throwing when no io is injected — exit is stubbed", async () => {
    // Drive the production path but stub process.exit so the test process survives; assert the shell
    // reaches exit with the gate code (proves the default IO wiring is real, not a no-op).
    const exitSpy = vi.spyOn(process, "exit").mockImplementation(((): never => undefined as never));
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await runTrajectoryCommand([{ argv: [CONTACT_TASK], renderEval: alwaysPassEntry }]);
      expect(exitSpy).toHaveBeenCalledWith(0);
      expect(logSpy).toHaveBeenCalled();
    } finally {
      exitSpy.mockRestore();
      logSpy.mockRestore();
    }
  });
});

describe("runEvalCommand — the `0 eval` shell drives evalRun then renders + exits", () => {
  it("--gate FAIL ⇒ exit 1; consults render-eval only, never a trajectory agent (judge never flips it)", async () => {
    const failing = fakeRenderEval(false);
    // The agent must NEVER be resolved by the eval verb (it grades the page, not the agent).
    const io = fakeIo();
    io.resolveAgent = vi.fn(() => {
      throw new Error("eval must not resolve a trajectory agent");
    }) as never;

    await runEvalCommand([{ argv: ["--gate"], renderEval: failing }], io);

    expect(failing.evaluateSandbox).toHaveBeenCalledTimes(1);
    expect(io.resolveAgent).not.toHaveBeenCalled();
    expect(io.exitCode).toBe(1);
    const text = io.lines.join("\n");
    expect(text).toMatch(/VERDICT\s+FAIL/);
    expect(text).toMatch(/gate\s+FAIL/);
  });

  it("--gate PASS ⇒ exit 0; exit mirrors the pure evalRun outcome", async () => {
    const io = fakeIo();
    await runEvalCommand([{ argv: ["--gate"], renderEval: alwaysPassEntry }], io);

    const direct = await evalRun({ gate: true }, alwaysPassEntry);
    expect(direct.exitCode).toBe(0);
    expect(io.exitCode).toBe(0);
    expect(io.lines.join("\n")).toMatch(/VERDICT\s+PASS/);
  });

  it("no --gate is informational: exit 0 even on a failing verdict (the gate is opt-in)", async () => {
    const io = fakeIo();
    await runEvalCommand([{ argv: [], renderEval: alwaysFailEntry }], io);
    expect(io.exitCode).toBe(0);
    expect(io.lines.join("\n")).toMatch(/informational/);
  });
});

describe("render helpers are pure (the text the Ink shell wraps)", () => {
  it("renderE2eOutcome summarizes a single TrajectoryResult", () => {
    const result: TrajectoryResult = {
      task: "add-contact-form",
      actuals: { toolCalls: 0, filesTouched: [], turns: 1, errors: 0, wallMs: 3 },
      budgetPass: true,
      renderEval: true,
      pass: true,
    };
    const outcome: CliOutcome<TrajectoryResult> = { exitCode: 0, result };
    const lines = renderE2eOutcome({ taskFile: "x" }, outcome);
    expect(lines.join("\n")).toMatch(/add-contact-form/);
    expect(lines.join("\n")).toMatch(/VERDICT\s+PASS\s+\(exit 0\)/);
  });

  it("renderEvalOutcome reports the verdict + gate decision", () => {
    const outcome: CliOutcome<RenderEvalVerdict> = { exitCode: 1, result: { pass: false } };
    const lines = renderEvalOutcome({ gate: true }, outcome);
    expect(lines.join("\n")).toMatch(/render-eval\s+FAIL/);
    expect(lines.join("\n")).toMatch(/VERDICT\s+FAIL\s+\(exit 1\)/);
  });
});
