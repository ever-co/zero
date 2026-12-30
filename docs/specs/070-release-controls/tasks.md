# Release control acceptance

- [x] T001 Bound and validate domains in both languages and share a request fixture.
- [x] T002 Exercise explicit provider entry points and verify failure behavior.
- [x] T003 Bind a local host setting to an authenticated assignment menu.
- [ ] T004 Verify identities, isolation and propagation on a hosted target.

See the [contract](./spec.md) for admission, caching and lifecycle requirements.

The shared [decision file](https://github.com/ever-co/zero/blob/34295e1af1d268a2172073f7ebbb387138c92ec3/docs/specs/070-release-controls/decisions.json) runs under both hosts. The [provider tests](https://github.com/ever-co/zero/blob/34295e1af1d268a2172073f7ebbb387138c92ec3/packages/plugins/release-controls/test/controls.test.ts) exercise managed SDKs offline. The [example](https://github.com/ever-co/zero/blob/34295e1af1d268a2172073f7ebbb387138c92ec3/examples/agent-loopback/src/run.ts) uses two local audiences and a denied guest. The [assignment replay cases](https://github.com/ever-co/zero/blob/34295e1af1d268a2172073f7ebbb387138c92ec3/packages/plugins/agent-delegation/test/board.test.ts) verify that a changed menu cannot reroute the recorded task.
