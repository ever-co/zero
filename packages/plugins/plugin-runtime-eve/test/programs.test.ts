/** 063 T022–023. Check the installed provider's public registration and input shape. */
import assert from "node:assert/strict";
import { it } from "vitest";
import { workflow } from "eve/tools/workflow";
import { completedProgramValue, serviceProgramOptions } from "../src/programs.js";

const review = {
  mode: "catalog", childLimit: 2, program: ["desk__hours"], directOnly: ["write", "agent"],
} as const;
const inventory = ["write", "desk__hours", "agent"];

it("compiles a complete immutable review and registers the public foreground tool", async () => {
  const directOnly = [...review.directOnly];
  const options = serviceProgramOptions({ ...review, directOnly }, inventory);
  directOnly.length = 0;
  assert.deepEqual(options, { mode: "execute", tools: true, maxSubagents: 2, exclude: ["agent", "write"] });
  assert(Object.isFrozen(options) && Object.isFrozen(options.exclude));
  const definition = workflow(options);
  assert("execute" in definition);
  const standard = definition.inputSchema["~standard"];
  assert(standard && typeof standard === "object" && "validate" in standard && typeof standard.validate === "function");
  assert("value" in await standard.validate({ js: "return 7" }));
  assert("issues" in await standard.validate({ js: 7 }));
});

it("keeps child-only programs out of the tool inventory", () => {
  const task = serviceProgramOptions({ mode: "background", childLimit: 1 });
  assert.deepEqual(task, { mode: "task", tools: false, maxSubagents: 1 });
  assert("task" in workflow(task));
  const wait = serviceProgramOptions({ mode: "foreground", childLimit: 128 });
  assert.deepEqual(wait, { mode: "execute", tools: false, maxSubagents: 128 });
  assert("execute" in workflow(wait));
});

it("rejects incomplete or stale reviews without echoing private names", () => {
  for (const live of [[], inventory.slice(1), [...inventory, "private"], [...inventory, "write"],
    ["agent", "write", "Desk__hours"], new Array<string>(513).fill("a")]) {
    assert.throws(() => serviceProgramOptions(review, live), { message: "Invalid program review" });
  }
  for (const program of [[], ["agent"], ["desk__hours", "write"], ["desk__hours", "desk__hours"]]) {
    assert.throws(() => serviceProgramOptions({ ...review, program }, inventory));
  }
  assert.throws(() => serviceProgramOptions({ ...review, directOnly: ["write", "agent", "agent"] }, inventory));
  const all = serviceProgramOptions({ ...review, program: inventory, directOnly: [] }, inventory);
  assert.deepEqual(all.exclude, []);
  for (const name of ["", "a\n", "a b", "a/b", "constructor", "__proto__", "*", "x".repeat(129)]) {
    assert.throws(() => serviceProgramOptions({ ...review, program: [name] }, [name, ...review.directOnly]));
  }
});

it("requires a bounded budget and a mode-specific shape even for untyped settings", () => {
  for (const childLimit of [0, -1, 1.5, 129, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => serviceProgramOptions({ ...review, childLimit }, inventory));
  }
  const parse = serviceProgramOptions as (value: unknown, live?: unknown) => unknown;
  for (const bad of [null, {}, ...["unknown", "background", "foreground"].map(mode => ({ ...review, mode })),
    { ...review, tools: true }, { ...review, directOnly: null }, { ...review, program: "desk__hours" }]) {
    assert.throws(() => parse(bad, inventory), { message: "Invalid program review" });
  }
  assert.throws(() => parse(review));
  assert.throws(() => parse({ mode: "background", childLimit: 3 }, inventory));
});

it("extracts only completed data from the installed provider's projection", async () => {
  const definition = workflow(serviceProgramOptions(review, inventory));
  const result = { opening: "09:00" };
  const output = await definition.toModelOutput!({
    calls: { completed: 3, rejected: 0, abandoned: 0, failed: 0, interrupted: 0 },
    logs: ["private diagnostics"], result,
  }, {
    callId: "reading", toolName: "program",
    getSandbox: async () => undefined,
    defaultModelOutput: value => ({ type: "json", value }),
  });
  assert.deepEqual(completedProgramValue(output, 3), result);
  assert.throws(() => completedProgramValue(output, 2));
  for (const completed of [0, 1024]) {
    const value = { result: null, calls: { completed }, notCompleted: [] };
    assert.equal(completedProgramValue({ type: "json", value }, completed), null);
  }
});

it("refuses partial, malformed and unrecognized outcomes without exposing data", () => {
  const value = { result: "private details", calls: { completed: 1 } };
  const reject = (output: unknown, expected = 1) =>
    assert.throws(() => completedProgramValue(output, expected), { message: "Incomplete program result" });
  for (const type of ["text", "error-text", "content", "error-json"]) reject({ type, value });
  for (const completed of [-1, 0.5, 1025, Number.NaN]) {
    reject({ type: "json", value: { ...value, calls: { completed } } }, completed);
  }
  for (const invalid of [null, [], {}, { calls: value.calls }, { result: value.result },
    { ...value, error: "private input" }, { ...value, notCompleted: [{ input: "private" }] },
    { ...value, notCompleted: null }, { ...value, calls: { completed: "1" } },
    { ...value, calls: { completed: 1, unknown: 0 } }]) {
    reject({ type: "json", value: invalid });
  }
  for (const outcome of ["failed", "rejected", "abandoned", "interrupted"]) {
    for (const count of [1, -1, null, "0"]) {
      reject({ type: "json", value: { ...value, calls: { completed: 1, [outcome]: count } } });
    }
  }
});
