/**
 * `@ever-zero/core/runtime` barrel — the 035 runtime seam surface.
 * @ever-zero/core · packages/core/src/runtime/index.ts
 *
 * Role: collect the runtime seam contract (`RuntimeProvider`/`AgentRuntime` + lifecycle/facet
 *   types), the honest `RuntimeCapabilities` descriptor, the `Session` lifecycle, the
 *   materialization hand-off (manifest + `runtimeArtifactStatus`), and the native default factory
 *   (`createNativeRuntime`) so the package index re-exports the seam from one place.
 *
 * FR/CON: FR-001 (the primary seam), FR-005/FR-006/FR-007 (facets), FR-008/CON-002 (hand-off),
 *   FR-013 (capabilities), NFR-005 (vendor/runtime-agnostic — no guest edge re-exported here).
 */

export type {
  RuntimeProvider,
  AgentRuntime,
  RuntimeHandle,
  RuntimeCtx,
  RuntimeSelection,
  RuntimeNeeds,
  FsGrant,
  SpanSink,
  ChannelFacet,
  ChannelDescriptor,
  InboundVerb,
  ScheduleFacet,
  ScheduleDescriptor,
  RuntimeCapabilities,
  CapabilityState,
  Session,
  SessionFacet,
  ArtifactTarget,
  RequiredArtifact,
  RequiredArtifactsManifest,
  RuntimeArtifactStatus,
} from "./runtime-provider.js";

export { runtimeArtifactStatus } from "./artifacts.js";
export { notProvided, provided } from "./capabilities.js";
export { createNativeRuntime } from "./native-runtime.js";
