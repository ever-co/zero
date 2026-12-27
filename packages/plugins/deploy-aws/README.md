# `@ever-zero/deploy-aws`

> **The `DeployTarget` for AWS** — Tier-0 on S3/CloudFront, Tier-1 on DynamoDB/ElastiCache, and the
> request pipeline as a container (Lambda-container / ECS) baked via the shared
> `@ever-zero/deploy-container` helper. License: Apache-2.0. Private/`restricted` publish. Spec:
> `docs/specs/010-deploy-targets/` (FR-015 licenses new cloud targets through the `DeployTargetRef`
> token seam — **no core edit**). Introduced for the platform pricing plan §5.1.

This plugin provides the `aws` target behind the `DeployTargetRef` token — **exactly one target wins
per environment**, selected in `ever.yml` and resolved once at boot (Constitution Principle 8: swap
it, never fork the core). Scoped `apply: "deploy"`, so develop/build never accidentally apply target
packaging.

## What ships here (IMPLEMENTED)

- **`AwsDeployTarget`** (`awsTarget()`) — packages the committed `BuildArtifact` into a deployable
  Docker build context via `@ever-zero/deploy-container` (the genuine Nitro `node-server` bundle + a
  Dockerfile). **Tier mapping** (`AWS_TIERS`): Tier-0 → a static dir (served from S3+CloudFront);
  Tier-1 + the semantic cache → managed Redis (ElastiCache); pipeline → a long-running container.
- **Plugin wiring** — provides the `aws` `DeployTarget`, registers the shared `deploy` CLI command
  (the same entrypoint `/deploy` calls — FR-012), and taps the sequential `deploy` lifecycle hook.
- **Secrets BY NAME** (`AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`) — resolved via the secrets
  provider, never inlined (Principle 9, FR-014).

## Honesty rule (NFR-006)

Baking the container context is local + creds-free. The privileged image build + push to ECR +
CloudFront wiring is the env-gated half: `deploy()` reports `provisioning: { status: "pending" }` and
**omits `url`** until a real publish sets `AWS_DEPLOY_URL` to the deployed host — we NEVER fabricate a
URL. It reads ONLY the committed artifact (no production DB, no network — FR-013, Principle 4).
