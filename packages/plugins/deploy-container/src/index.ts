/**
 * @ever-zero/deploy-container — the SHARED container bake helper for the cloud DeployTarget plugins
 * (pricing Phase 5, plan §5.1). This package is a LIBRARY, not a DeployTarget plugin: it has no
 * `definePlugin` default export and provides no `DeployTargetRef`. Instead `deploy-aws`,
 * `deploy-azure`, and `deploy-digitalocean` import {@link bakeContainerContext} so the Docker
 * build-context logic lives in exactly ONE place (the plan's explicit "shared bake helper rather
 * than duplicating Docker logic per cloud").
 *
 * It deliberately reuses `@ever-zero/deploy-node`'s real Nitro `node-server` bake for the runnable server
 * bundle and only adds the host-agnostic Dockerfile/.dockerignore layout on top — so every cloud
 * ships the SAME bundle the standalone runtime does, wrapped for OCI. Baking is creds-free + local;
 * the image build + registry push (the URL-yielding privileged half) stays env-gated per cloud.
 *
 * Trace: pricing plan §5.1; FR-001/006/007/013, NFR-002/006, §15.3 d, §37.
 */

export {
  bakeContainerContext,
  renderDockerfile,
  renderDockerignore,
  DEFAULT_BASE_IMAGE,
  DEFAULT_CONTAINER_PORT,
} from "./bake.js";
export type { BakeContainerOptions, BakedContainerContext } from "./bake.js";

/** Package version marker (pre-alpha), parity with sibling @ever-zero/* packages. */
export const VERSION = "0.0.0";
