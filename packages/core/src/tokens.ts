/**
 * Capability tokens — the typed refs by which the kernel resolves exactly one implementation
 * per seam.
 * @ever-zero/core · packages/core/src/tokens.ts
 *
 * The token machinery (`ProviderRef`, `defineToken`) is owned by feature 001 in `@ever-zero/plugin`;
 * here we POINT those refs at the now-real `@ever-zero/core` interfaces and re-export them so the
 * runtime references each seam by typed token, never by vendor identity (FR-014; §75.3;
 * data-model "capability tokens / seam sockets").
 *
 * `@ever-zero/plugin` is a PEER dependency (it itself peer-depends on `@ever-zero/core`); the dependency
 * is one-directional at runtime — the token *factory* lives in plugin, the seam *types* live here.
 *
 * Cardinality intent (enforced by the kernel registry, feature 001; asserted by the conformance
 * suite §D):
 *   - AgentProviderRef     → EXACTLY ONE  AgentProvider     wins per environment (§72.2/§75.3)
 *   - GroundingProviderRef → EXACTLY ONE  GroundingProvider wins per environment
 *   - DecodeBackendRef     → AT MOST ONE  DecodeBackend     (optional seam)
 *
 * Invariant: swapping the adapter behind a token touches neither the core nor another seam, and
 * orchestration stays byte-identical (FR-015; §42/§75.3).
 */

import { defineToken, type ProviderRef } from "@ever-zero/plugin";

import type { AgentProvider } from "./agent/agent-provider.js";
import type { GroundingProvider } from "./grounding/grounding-provider.js";
import type { DecodeBackend } from "./decode/decode-backend.js";
import type { RuntimeProvider } from "./runtime/runtime-provider.js";
import type { ProjectLayout } from "./onramp/layout/types.js";
import type { GovernanceProvider } from "./governance/provider.js";
import type { ChannelProvider } from "./channels/channel-provider.js";

/** The seam socket for the request-rendering Agent. EXACTLY ONE wins per environment. */
export const AgentProviderRef: ProviderRef<AgentProvider> =
  defineToken<AgentProvider>("@ever-zero/core:agent-provider");

/** The seam socket for the retrieval/grounding provider. EXACTLY ONE wins per environment. */
export const GroundingProviderRef: ProviderRef<GroundingProvider> =
  defineToken<GroundingProvider>("@ever-zero/core:grounding-provider");

/** The seam socket for the optional low-level decode backend. AT MOST ONE per environment. */
export const DecodeBackendRef: ProviderRef<DecodeBackend> =
  defineToken<DecodeBackend>("@ever-zero/core:decode-backend");

/**
 * The seam socket for the PRIMARY runtime attachment point (035-runtime-provider; FR-001). EXACTLY
 * ONE runtime wins per environment; the NATIVE runtime is the DEFAULT when none is selected. The
 * runtime is the swappable FIELD behind the Agent, not the handler (Constitution Principle 2). This
 * is the @ever-zero/core token plugins PROVIDE / the kernel RESOLVES (exactly as `provider-ai-sdk`
 * re-exports `AgentProviderRef` from this package rather than minting its own).
 *
 * The contract docs use the id "ever.runtime" illustratively; here we follow the established
 * `@ever-zero/core:` id convention (matching `AgentProviderRef`/`GroundingProviderRef`/`DecodeBackendRef`
 * above). The cosmetic `ever.runtime` mirror lives in `@ever-zero/plugin` for surface-consistency.
 *
 * TODO(035 CL-5): token naming — canonical token name is `AgentRuntimeRef`; `RuntimeProviderRef`
 *   is the alias (matching `AgentProviderRef → AgentProvider`). The `ever.yml` selection LAYER key
 *   is `runtime:` (FR-016) — independent of this token id (research.md CL-5).
 */
export const AgentRuntimeRef: ProviderRef<RuntimeProvider> =
  defineToken<RuntimeProvider>("@ever-zero/core:agent-runtime");

/** Alias of {@link AgentRuntimeRef} — the SAME socket under the `RuntimeProviderRef` name (CL-5). */
export const RuntimeProviderRef: ProviderRef<RuntimeProvider> = AgentRuntimeRef;

/**
 * The always-on native layout-recognition seam (036-agent-layout-recognition; FR — read-only
 * per-concept recognition). UNLIKE `AgentProviderRef`/`AgentRuntimeRef`, this is NOT a winner-
 * take-all `ProviderRef` in spirit: there is EXACTLY ONE always-on resolver and no plugin behind
 * it — what varies per project is the `ProjectLayout` it produces, not which provider wins. It is
 * still minted via `defineToken<ProjectLayout>` purely for SURFACE CONSISTENCY (every seam is a
 * typed token); the kernel binds the one resolver and resolves the layout ONCE EARLY at boot,
 * before provider/runtime selection, then freezes it for the process lifetime.
 *
 * The contract doc uses the id "ever.layout" illustratively; here we follow the established
 * `@ever-zero/core:` id convention (matching `AgentRuntimeRef='@ever-zero/core:agent-runtime'`). The cosmetic
 * `ever.layout` mirror lives in `@ever-zero/plugin` for surface-consistency.
 */
export const ProjectLayoutRef: ProviderRef<ProjectLayout> =
  defineToken<ProjectLayout>("@ever-zero/core:project-layout");

/**
 * The native risk-tier governance seam (039-risk-tiers; FR-019). Like `ProjectLayoutRef`, this is
 * NOT a winner-take-all `ProviderRef` in spirit: the governance ENGINE is core + ALWAYS-ON — the
 * kernel binds a DEFAULT provider (the fixed `TIER_POSTURE` mapping; default tier `standard`) with NO
 * `providers:` selection required, and resolves the `GovernancePosture` ONCE at boot. A later
 * 047-compliance-frameworks package contributes tier-conditional controls BEHIND this seam (tighten-
 * only floor — FR-014/017); it does NOT win the token. It is still minted via
 * `defineToken<GovernanceProvider>` purely for SURFACE CONSISTENCY (every seam is a typed token).
 *
 * Follows the established `@ever-zero/core:` id convention (matching
 * `AgentRuntimeRef='@ever-zero/core:agent-runtime'` / `ProjectLayoutRef='@ever-zero/core:project-layout'`). The
 * cosmetic `ever.governance` mirror lives in `@ever-zero/plugin` for surface-consistency.
 */
export const GovernanceProviderRef: ProviderRef<GovernanceProvider> =
  defineToken<GovernanceProvider>("@ever-zero/core:governance");

/**
 * The seam socket for the native INBOUND-CHANNEL provider (038-channels; FR-002). EXACTLY ONE
 * `ChannelProvider` wins per environment: it mounts the enabled channel kinds, runs the ordered
 * fail-closed auth walk, verifies+normalizes a delivery into `Untrusted<InboundMessage>`, clears
 * the policy gate, and bridges the message into the UNCHANGED request pipeline (resolved ONCE at
 * boot under least privilege, secrets by name). Channel KINDS register separately as accumulating
 * CONTRIBUTIONS through the `ChannelKindPoint` in `@ever-zero/plugin` (provider-vs-contribution split,
 * mirroring `AgentRuntimeRef` vs the kind points). With NO `channel:` selection nothing mounts and
 * the project projects outward exactly as today (additive, OSS-default).
 *
 * The contract doc uses the id "ever.channel" illustratively; here we follow the established
 * `@ever-zero/core:` id convention (matching `AgentRuntimeRef='@ever-zero/core:agent-runtime'`). The cosmetic
 * `ever.channel` mirror lives in `@ever-zero/plugin` for surface-consistency; the `ever.yml` selection
 * LAYER key is `channel:` (or `providers.channel`) — independent of this token id.
 */
export const ChannelProviderRef: ProviderRef<ChannelProvider> =
  defineToken<ChannelProvider>("@ever-zero/core:channel-provider");

/** Re-export the ref type so adapters can annotate `provides` entries without a plugin import. */
export type { ProviderRef } from "@ever-zero/plugin";
