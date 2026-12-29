---
title: Examples
sidebar_position: 6
---

# Examples

Start with [A public site with a private agent](./guides/site-and-agent.md) to run a site, export its public pages, and ask questions in an authenticated session. Both hosts have offline examples.

| Example | What it exercises | Verification from the workspace root |
|---|---|---|
| [TypeScript trail guide](./specs/058-portable-web/application.md) | Public HTML, JSON and Markdown, guest sessions, CSRF, private answers, replay and logout | `pnpm --filter @ever-zero-example/portable-app test` |
| [Rust reading desk](./specs/062-rust-agent/site.md) | A native article server, local text retrieval, distinct readers and private history | `cargo test --locked --manifest-path rust/examples/site-agent/Cargo.toml` |
| [Authenticated service](./integrations/runtime-eve.md) | Two readers, file input, usage, recovery and structured rendering with a deterministic test model | `pnpm --filter @ever-zero-example/agent-loopback start` |
| [Scheduled publication](./specs/061-portable-queues/spec.md) | Local SQLite scheduler, queued work, interrupted publication and retry with two workers | `pnpm --filter @ever-zero-example/scheduled-queue test` |

Install the workspace and build the TypeScript dependencies before running the pnpm commands. The Rust examples use stable Rust with Cargo. See the [examples directory](https://github.com/ever-co/zero/tree/develop/examples) for additional projects.

## hello-ever

The end-to-end smoke (`@ever-zero-example/hello-ever`): boots the **real** kernel, runtime, and `@ever-zero/kit-html` against the sample facts in `data/`, renders route `/`, and proves the faithfulness gate. Only the model + retrieval are mocked (a deterministic in-file echo agent — no model key, no network).

```bash
pnpm --filter @ever-zero-example/hello-ever start
# (equivalently: tsx examples/hello-ever/src/run.ts)
```

→ [`examples/hello-ever`](https://github.com/ever-co/zero/tree/develop/examples/hello-ever)

## jobs-site

The headline **code-free data repo**: jobs content + `ever.yml` + reviewable `.ever/` guidance — zero application code. There is nothing to "run" inside it: it is pure data the framework renders.

→ [`examples/jobs-site`](https://github.com/ever-co/zero/tree/develop/examples/jobs-site)

## jobs-site-personalized

The same jobs data with coarse visitor-class personalization (`auth: auth:oauth` + a `personalization:` block, cached per `(route, visitorClass)`); identity never enters a shared cache key, and the canonical render is never displaced. Also a pure data repo.

→ [`examples/jobs-site-personalized`](https://github.com/ever-co/zero/tree/develop/examples/jobs-site-personalized)

## jobs-site.test

The acceptance harness (`@ever-zero/example-jobs-site`) pinning the jobs-site behaviors — inference flip, confidence-gated extraction, scoped invalidation, bi-modal projection, golden snapshots, personalization — over deterministic seam fakes.

```bash
pnpm --filter @ever-zero/example-jobs-site test
```

→ [`examples/jobs-site.test`](https://github.com/ever-co/zero/tree/develop/examples/jobs-site.test)

## Creds-free, end to end

All examples run **without any model key**: `hello-ever` wires a deterministic in-repo echo agent, and the jobs-site harness models its seams with deterministic fakes. See [Getting Started](./getting-started.md) for the offline-provider details.
