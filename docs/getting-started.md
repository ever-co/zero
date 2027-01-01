---
title: Getting Started
sidebar_position: 2
---

# Getting Started

## Prerequisites

- **Node 26.15.1 or later**
- **pnpm 9** (see the root `package.json` `engines` / `packageManager` fields)

The monorepo is orchestrated by **Turborepo** (`turbo.json`) — every root script below is a `turbo run` pipeline with `^build` dependency ordering and caching.

For a public page and private conversation in TypeScript or Rust, follow [A public site with a private agent](./guides/site-and-agent.md). Rust examples use stable Cargo with edition 2024 support. They can run independently of the TypeScript workspace.

## Install and run the end-to-end example

```bash
pnpm install                 # install the workspace

# Run the end-to-end example: boots the kernel, resolves providers (mocking ONLY the
# model + retrieval), builds the runtime, renders route "/", and lowers the IR to HTML.
pnpm --filter @ever-zero-example/hello-ever start
# (equivalently: tsx examples/hello-ever/src/run.ts)
```

The example at [`examples/hello-ever/`](https://github.com/ever-co/zero/tree/develop/examples/hello-ever) wires the **real** framework packages (`@ever-zero/kernel`, `@ever-zero/runtime`, `@ever-zero/kit-html`, `@ever-zero/core`, `@ever-zero/plugin`) end-to-end against the sample facts in `examples/hello-ever/data/`; nothing in the pipeline itself — cache, tier selection, the faithfulness gate, projection — is mocked.

## Build, typecheck, test

```bash
pnpm build                   # build every package (docs site excluded; turbo-ordered)
pnpm typecheck               # type-check every package
pnpm test                    # run the vitest suites

pnpm dev:docs                # serve this documentation site locally (apps/docs)
pnpm build:docs              # build the documentation site
```

## Run the CLI from source

After `pnpm build`, check the two entry points from the repository root. The local
scripts load TypeScript workspace exports with the checkout's `tsx` dependency.

```bash
node scripts/zero.mjs --help
node scripts/create-ever-zero.mjs --help
```

To create a project outside the framework checkout, choose an unused directory.

```bash
node scripts/create-ever-zero.mjs acme --target-dir ../acme --yes
```

The scaffolder creates `../acme/ever.yml` and `../acme/.ever/`. When a guide uses `0`, run
`node` with the absolute path to `scripts/zero.mjs` from the directory of your project.

## Once the packages are published

The packages are not on npm yet: the `ever-zero-cli` and `create-ever-zero` names hold placeholder releases that do nothing, and the `@ever-zero/*` packages are not published. Run Ever Zero from a checkout, as above: after `pnpm build` the `0` binary is `scripts/zero.mjs`. Once the packages are published, scaffolding a fresh project will be:

```bash
npm i -g ever-zero-cli            # installs the CLI aliases
npx create-ever-zero@latest       # scaffold a data repo (no app code)
0                            # teach your site in the agentic console; get a live preview
                             #   — runs with NO model key via the offline provider;
                             #     set AI_GATEWAY_API_KEY to use a live model
0 add ui                     # install the optional dashboard plugin (@ever-zero/plugin-ui)
0 ui                         # open the dashboard over your ever-workspace repo
```

:::note PowerShell
In PowerShell a bare `0` is a number, so `0 build` is a syntax error there: type `zero build` instead (or `ever 0 build` with the [Ever router](https://github.com/ever-co/cli)).
:::

## Creds-free by default

`0` is **demoable creds-free**: when no model credential is configured, `@ever-zero/provider-ai-sdk`'s offline provider answers with a deterministic, schema-valid DEV/OFFLINE plan, so bare `0` and the examples run with **no model key**. The real model path activates automatically when `AI_GATEWAY_API_KEY` (or a granted secret handle) is set — force either mode with `EVER_AGENT_OFFLINE`.

## Next steps

- Understand the [architecture](./architecture.md) — the substrate, the request lifecycle, and the data repo.
- Browse the [packages](./packages.md) that make up the framework.
- Learn the [`0` CLI](./cli.md) and its teaching commands.
- Run the other [examples](./examples.md).
