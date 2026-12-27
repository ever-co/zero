# `@ever-zero/deploy-container`

> **The SHARED container (OCI/Docker) bake helper for the cloud `DeployTarget` plugins.** It is a
> LIBRARY, not a `DeployTarget` — it provides no `DeployTargetRef`. License: Apache-2.0. Private/`restricted`
> publish. Spec: `docs/specs/010-deploy-targets/`; introduced for the platform pricing plan §5.1
> ("a shared `deploy-container` bake helper rather than duplicating Docker logic per cloud").

## Why this exists

`deploy-aws` (ECS / Lambda-container), `deploy-azure` (Container Apps / Functions), and
`deploy-digitalocean` (App Platform / Droplet) all ship the **same** deliverable: a runnable
container image built from the committed Nitro `node-server` bundle. Rather than each plugin
re-implementing the Docker layout, they all call `bakeContainerContext()` here.

## What ships here (IMPLEMENTED)

- **`bakeContainerContext(artifact, opts)`** — bakes a REAL, deployable Docker build context on disk:
  1. delegates the runnable server bundle to `@ever-zero/deploy-node`'s `bakeNitroBundle` (createNitro →
     prepare → copyPublicAssets → build) — the genuine `node-server` Nitro bundle, identical to what
     the standalone target ships; then
  2. writes a deterministic `Dockerfile` (a slim web-standard Node base image that runs
     `server/index.mjs`) + a `.dockerignore` beside it, ready for `docker build` / a cloud builder.
- **`renderDockerfile` / `renderDockerignore`** — the deterministic file renderers (pure, testable).
- **`DEFAULT_BASE_IMAGE` (`node:26-slim`) / `DEFAULT_CONTAINER_PORT` (`3000`)** — overridable per cloud.

## Honesty rule (NFR-006)

Baking is **purely local and creds-free** — it produces the build context; it does **NOT** build or
push an image. The image build + registry push is the env-gated, per-cloud privileged half that runs
in each target's `deploy()` and only then yields a real URL. This helper never fabricates a registry
ref or a host URL. It reads ONLY the committed `BuildArtifact` (no production DB, no network — FR-013,
Principle 4); the same artifact bakes the same context (NFR-002).

## Usage (from a cloud target)

```ts
import { bakeContainerContext } from "@ever-zero/deploy-container";

const ctx = await bakeContainerContext(artifact, { baseImage: "node:26-slim", port: 3000 });
// ctx.contextDir  → the dir to `docker build`
// ctx.dockerfilePath, ctx.dockerignorePath
// ctx.bundle.runtimeBundleRef → the baked server/index.mjs the image runs
```
