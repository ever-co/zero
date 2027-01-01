# Review an isolated program

Use a normal [scoped tool call](./catalog.md) when the model needs a single fact. For a known sequence, a host can explicitly dispatch a series of typed operations in TypeScript or Rust. Both approaches retain the existing grant checks without running generated source.

A service project can instead opt into a program that processes intermediate results inside an isolated engine. This is a separate capability of the worker. A browser session, a tool constructor or an attached client alone cannot establish that the worker has this engine.

## Contract

- FR-026. Require a host-chosen foreground or background mode for child orchestration, or foreground mode with a reviewed catalog. Require a positive integer limit of at most 128 child calls. The provider's remaining execution limits still apply. The limit does not cover ordinary tool calls or measure the cost of a child.
- FR-027. For catalog access, compare the complete, independent inventory of eligible tool, connection and child names with an explicit split between program access and direct use only. Reject omissions, additions, overlap, duplicates, invalid names and a review that grants nothing. Compile immutable options without retaining the caller's arrays.
- FR-028. Keep the provider binding out of the default entry and native packages. Use only a public, typed constructor. Do not execute program source in the application, export provider definitions as facts or extend the native tool grants. Include no tool inventory in a configuration error.

## Configure a worker

In an optional Eve project, put the following binding in an authored tool module. Obtain `inventory` from the worker's complete fixed catalog, independently of the review. Include eligible agents, mounted tools and connections by their exact service names. The example uses a three-entry inventory.

```ts
import { workflow } from "eve/tools/workflow"
import { serviceProgramOptions } from "@ever-zero/plugin-runtime-eve/programs"

const inventory = ["library__hours", "library__address", "library__change"]
export default workflow(serviceProgramOptions({
  mode: "catalog",
  childLimit: 2,
  program: ["library__hours", "library__address"],
  directOnly: ["library__change"],
}, inventory))
```

The adapter accepts up to 512 distinct names of up to 128 characters each. Use an ASCII letter followed by letters, digits, underscores or hyphens. Names are case-sensitive. Object prototype names are reserved.

The provider receives exact exclusions. It has no persistent allowlist for this option. A tool added after review could otherwise become available. **Use a fixed inventory and rebuild on every change.** If the host cannot establish that inventory, leave catalog mode disabled. A direct-only entry can still be called directly under its own policy. Enforce live authorization at every effect. Require approvals and idempotency where appropriate. Never supply credentials to a program.

For orchestration with child agents only, use `serviceProgramOptions({ mode: "foreground", childLimit: 2 })` to wait for a result or `serviceProgramOptions({ mode: "background", childLimit: 2 })` to receive a task. Review the inherited child grants separately in both modes. Neither accepts a tool inventory.

## Verify the deployment

Build the service project with the tool module present. Check engine registration and support for durable continuations before routing a real turn. Verify a read from two permitted tools, a denied program call, an independent direct call, a paused decision and a restart with the same delivery ID. Confirm that cancellation stops new calls and that a failed or incomplete result cannot count as success. If registration is missing, disable the program binding and retain the host's ordinary scoped calls. Never retry program text in the host process.

See the [optional provider's program contract](https://eve.dev/docs/tools/code-mode) for isolation limits, supported calls and resume behavior.

## FR-029. Admit a completed result

Only evaluate a tool result that matches the host's pending call ID and registered program name. Pass the original model-facing output and the expected count of completed operations to `completedProgramValue(output, count)`. Count completed calls, including any question that received an answer. Do not count ordinary searches. Keep this count in host policy.

The helper accepts a JSON result with the exact completion count. It rejects errors, malformed counters, unknown outcomes, unfinished calls and truncated text, without echoing any logs, inputs or partial data. The returned value is still untrusted. Validate it against the application's own schema before using it. It cannot grant permissions or prove that a remote side effect occurred. Programs that intentionally catch an error can report a failed outcome to the host separately, but they must not treat a partial result as an ordinary success.

## Acceptance scenario

Run the [program worker](../../../examples/agent-loopback/README.md#run-the-optional-program-worker) with no deployment credentials. The ordinary example remains independent. The worker serves only the private session channel and its fixed tools. List the eligible names from the project directory before boot. Fail on extra tool files or a namespace that the inventory does not cover. Disable optional defaults. Keep the two inventory sources separate so a new tool cannot add itself to the review.

1. The model issues one program call with two independent reads. The program must use the returned values and stop at a question.
2. Restart the service, reattach to the same session and verify its original prompt. Reject access from a different reader. Accept the answer from the original reader and check both receipts. Reopen the session to verify the committed reply without sending the question again.
3. Prove that a third lookup is available directly and refused inside a program. Failure to load the engine is a failed check.
4. Cancel a different turn while it waits for input. Verify the turn is cancelled with no pending decision and no answer.

Require the expected number of completed calls and a validated result. An error, a partial call or a missing provider result cannot be projected as a successful answer. Treat process restart and hosted deployment recovery as distinct checks.

## FR-030. Share the review across hosts

The tool review and completion rules are native application contracts. A host may select any execution engine, including a worker in another language. The application never evaluates program source. It sends a request only to an authorized engine that can enforce the reviewed inventory and budget. A host that dispatches the child calls itself can use a separate counter for each program run.

Use `compileProgram` from `@ever-zero/runtime/programs` or `ProgramPolicy::compile` from `ever_zero_agent::programs` with the Rust `catalog` feature. The inputs are the same review object and independently supplied name array. Omit the array in either child-only mode. Bind these flat names to the host's own namespaced tools. A review names a fixed set of eligible operations. It cannot broaden a live grant.

```ts
const policy = compileProgram(review, inventory)
const budget = policy.start()
if (!policy.allows(name) || !await authorize(name, input)) throw new Error("Unavailable")
if (isChild && !budget.takeChild()) throw new Error("Child budget exhausted")
```

```rust
let policy = ProgramPolicy::compile(&review, Some(&inventory))?;
let mut budget = policy.start();
if !policy.allows(name) || !authorize(name, input) {
    return Err(Unavailable);
}
if is_child && !budget.take_child() {
    return Err(Unavailable);
}
```

Keep a single budget with the run. Claim a slot after authorization and before dispatch. A failed dispatch still spends its slot. A resumed program needs the same remaining count. These in-process counters do not persist state or coordinate distributed workers. A durable provider must enforce its own equivalent limit across restarts.

The portable receipt has a `result`, an outcome counter object named `calls`, an optional empty `notCompleted` array and no `error` field. The allowed outcomes are `completed`, `failed`, `rejected`, `interrupted` and `abandoned`. Only the first may be nonzero. Require an exact number of completed operations from 0 to 1,024. Use `completedValue` or `completed_value` before applying the application's result schema. The service adapter unwraps its own transport envelope first.

Verify the same review, name and outcome fixtures on both hosts. Include empty inventories, invalid child limits, missing and additional tools, a changed grant, repeated names and partial output. Keep all service SDK imports outside the native hosts.
