# `@ever-zero/deploy-azure`

> **The `DeployTarget` for Azure** — Tier-0 on Blob Storage/Front Door, Tier-1 on Azure Cache for
> Redis, and the request pipeline as a container (Azure Functions container / Container Apps) baked
> via the shared `@ever-zero/deploy-container` helper. License: Apache-2.0. Private/`restricted` publish. Spec:
> `docs/specs/010-deploy-targets/` (FR-015 licenses new cloud targets through the `DeployTargetRef`
> token seam — **no core edit**). Introduced for the platform pricing plan §5.1.

This plugin provides the `azure` target behind the `DeployTargetRef` token — **exactly one target
wins per environment**, selected in `ever.yml` and resolved once at boot (Constitution Principle 8).
Scoped `apply: "deploy"`.

## What ships here (IMPLEMENTED)

- **`AzureDeployTarget`** (`azureTarget()`) — packages the committed `BuildArtifact` into a deployable
  Docker build context via `@ever-zero/deploy-container`. **Tier mapping** (`AZURE_TIERS`): Tier-0 → static
  dir (Blob+Front Door); Tier-1 + semantic cache → managed Redis (Azure Cache); pipeline → a
  long-running container.
- **Plugin wiring** — provides the `azure` `DeployTarget`, registers the shared `deploy` CLI command
  (FR-012), taps the sequential `deploy` lifecycle hook.
- **Secret BY NAME** (`AZURE_CREDENTIALS`) — resolved via the secrets provider, never inlined.

## Honesty rule (NFR-006)

Baking the container context is local + creds-free. The privileged image build + push to ACR + Front
Door wiring is the env-gated half: `deploy()` reports `provisioning: { status: "pending" }` and
**omits `url`** until a real publish sets `AZURE_DEPLOY_URL` — we NEVER fabricate a URL. Reads ONLY
the committed artifact (no production DB, no network — FR-013, Principle 4).
