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
