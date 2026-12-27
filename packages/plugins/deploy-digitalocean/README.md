# `@ever-zero/deploy-digitalocean`

> **The `DeployTarget` for DigitalOcean** — Tier-0 on Spaces/CDN, Tier-1 on Managed Redis/disk, and
> the request pipeline as a container (App Platform / Droplet) baked via the shared
> `@ever-zero/deploy-container` helper. License: Apache-2.0. Private/`restricted` publish. Spec:
> `docs/specs/010-deploy-targets/` (FR-015 licenses new cloud targets through the `DeployTargetRef`
> token seam — **no core edit**). Introduced for the platform pricing plan §5.1.

This plugin provides the `digitalocean` target behind the `DeployTargetRef` token — **exactly one
target wins per environment**, selected in `ever.yml` and resolved once at boot (Constitution
Principle 8). Scoped `apply: "deploy"`.

## What ships here (IMPLEMENTED)

- **`DigitalOceanDeployTarget`** (`digitalOceanTarget()`) — packages the committed `BuildArtifact`
  into a deployable Docker build context via `@ever-zero/deploy-container`. **Tier mapping**
  (`DIGITALOCEAN_TIERS`): Tier-0 → static dir (Spaces+CDN); Tier-1 + semantic cache → managed Redis;
  pipeline → a long-running container.
- **Plugin wiring** — provides the `digitalocean` `DeployTarget`, registers the shared `deploy` CLI
  command (FR-012), taps the sequential `deploy` lifecycle hook.
- **Secret BY NAME** (`DIGITALOCEAN_ACCESS_TOKEN`) — resolved via the secrets provider, never inlined.

## Honesty rule (NFR-006)

Baking the container context is local + creds-free. The privileged image build + push to DOCR + App
Platform wiring is the env-gated half: `deploy()` reports `provisioning: { status: "pending" }` and
**omits `url`** until a real publish sets `DIGITALOCEAN_DEPLOY_URL` — we NEVER fabricate a URL. Reads
ONLY the committed artifact (no production DB, no network — FR-013, Principle 4).
