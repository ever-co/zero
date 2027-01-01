# Turn composition acceptance tasks

- [x] T001 Bind a resource selector to a native conversation. Check that approvals and replays do not cause duplicate discovery.
- [x] T002 Filter search by permission and exact namespace. Block a guessed name, a duplicate registration, invalid arguments and a revoked grant.
- [x] T003 Exercise overlapping calls, response size limits, cancellation and an escaped handle after settlement.
- [x] T004 Exercise a failing observer. Ensure events contain no message, principal, arguments, result or exception.
- [x] T005 Use a real inference adapter to validate the search and call schemas and execute a deterministic multi-step request offline.
- [x] T006 Assert the actual receiving model in generation and streaming. Check an explicit route refusal and preserve default failover.
- [x] T007 Exercise step selection before each model call. Check bounds, gate failures, cancellation, unsupported inference adapters and committed replay.
- [x] T008 Change namespaces and approved skills mid-turn. Verify a stale discovery, a forged call and a pending authorization cannot cross the new boundary.
- [x] T009 Trim old exchanges and tool groups. Check the resulting model input and replay a receipt from a hidden exchange.
- [x] T010 Select a reviewed Rust provider before generation. Require a conservative capability intersection. Verify the same whole-exchange byte limits in Rust and TypeScript against the [shared cases](https://github.com/ever-co/zero/blob/34295e1af1d268a2172073f7ebbb387138c92ec3/docs/specs/063-turn-composition/history-v1.json).

- [x] T011 Enable an optional [retained-history summary](./recap.md) on both hosts. Recompute after retention changes without inventing turns or calling another service.

- [x] T012 Check command misuse, leading whitespace, case, search grants, qualified names and operation limits.

- [x] T013 Run [manual compaction](./recap.md#manual-controls) on TypeScript and Rust with the same memory and SQLite scenarios. Check cursor stability, unfinished work, repeated keys, retained replies and correction receipts across workers.

- [x] T014 Run [ranked catalog searches](./catalog.md) in both native hosts with the same names, denied entries, qualified queries, command corrections, limits and byte ceilings. Verify that only returned entries become callable.
- [x] T015 Exercise a scoped Rust tool loop on a real reservation, including authorization after validation, approval, cancellation during a grant, replay, model routing, step changes and summary windows. Check the default Rust build without catalog dependencies.

- [x] T016 Add [private selection inputs](./selection.md) to both native hosts. Test bounded data, isolation, races, failed loaders and revision changes.
- [x] T017 Verify that fresh catalog grants and callbacks govern real turns on hits in both languages.
- [x] T018 Exchange data and catalog snapshots in both directions across fresh SQLite workers.

- [x] T019 Mount the same reviewed tool extension twice on the TypeScript and Rust hosts. Test qualified calls, namespace collisions, duplicate tools, invalid revisions and hidden mounts.
- [x] T020 Cover revocation during selection, approval and execution, a step narrowing its namespaces and receipt replay. Suppress late results without replaying an effect.
- [x] T021 Reopen a private state slot across processes using the same scope, session, mount and release. Verify isolation by caller, mount, package, revision and session.

- [x] T022 Match a fixed tool and child inventory against a complete review. Exercise additions, removals, duplicates, malformed names, disjoint grants, mutation and the child budget.
- [x] T023 Bind the three opt-in execution modes using the public service constructor. Check the installed input schema, foreground and background shapes, both package export maps and an engine-free default entry.
- [x] T024 Verify an isolated project build, a program that reads two approved tools, a suspended human decision, a denied call, cancellation and recovery on the selected durable worker before enabling it.
- [x] T025 Check complete and partial program results, counter bounds, unknown outcomes and failure redaction against the public model-output shape. Keep application-specific data validation in the caller.
- [x] T026 Verify the shared program review, child reservation and completion cases on both native hosts. Preserve the optional service adapter's constructor contract.
