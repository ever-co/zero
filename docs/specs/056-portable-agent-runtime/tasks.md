# Portable agent runtime acceptance tasks

- [x] T001 Exercise installed client session creation, send, successful delivery and rejection.
- [x] T002 Keep a session-bound request facet and implement close.
- [x] T003 Check child environment, startup and cleanup.
- [x] T004 Upgrade inference and isolation dependencies, regenerate lockfile, typecheck, run tests and boot.
- [ ] T005 Exercise live credentials separately from mandatory offline CI.
- [x] T006 Check provider package entry points on upgrade, including experimental modules. Classify them by owner and keep the client adapter narrow.

- [x] T007 Exercise incompatible session ownership through the installed service client. Verify redaction, no automatic retry or replacement, and access to recorded history.

[Host support and release gates](./delivery.md)
