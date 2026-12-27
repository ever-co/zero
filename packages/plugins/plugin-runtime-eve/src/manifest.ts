/**
 * @ever-zero/plugin-runtime-eve · manifest.ts — the Eve `agent/` required-artifacts manifest (043).
 *
 * Role: declare `EVE_REQUIRED_ARTIFACTS` — the Eve `agent/` tree the 037 materialization layer must
 *   produce from a code-free data repo (P1). Each slot maps an Eve `agent/` path to a 037
 *   {@link ArtifactKind} + {@link GeneratorHint} + the facts it derives from (data-model §8):
 *     agent/agent.ts              <- model/runtime + identity            agent-entry       deterministic
 *     agent/instructions.md       <- assembled instructions (+SOUL/RULES) instructions      deterministic
 *     agent/sandbox.ts            <- sandbox selection                    sandbox-module    deterministic
 *     agent/tools/<n>.ts          <- tools/<n>.yaml OR a learned tool     tool-module       ai
 *     agent/channels/<n>.ts       <- declared channels (root-only)        channel-module    deterministic
 *     agent/connections/<n>.ts    <- declared MCP/OpenAPI connections     connection-module deterministic
 *     agent/schedules/<n>.ts      <- ever.yml schedule: (root-only)       schedule-module   deterministic
 *     agent/skills/<n>/SKILL.md   <- .ever/skills/<n>/SKILL.md            skill-copy        copy (verbatim)
 *
 * The manifest is PURE over presence/shape (the 037 `TargetContext`), NEVER fact bytes; it GENERATES
 * NOTHING. The Eve `agent/` tree is a BUILD ARTIFACT, never a fact (P1). Channels + schedules are
 * ROOT-ONLY and capability-gated (declared only when the capability is present). Identity is
 * path-derived (no name/id synthesized).
 *
 * FR/CON: FR-004 (declare the manifest), FR-005 (hand off to 037; generate nothing here),
 *   Constitution P1 (facts not code), NFR-005 (no Eve internal imported — only path strings + 037
 *   shapes). Matches the vendored `eve-config.schema.json` companion artifact map.
 *
 * THIS UNIT (U2 — config/needs/manifest): `declareEveManifest`/`EVE_REQUIRED_ARTIFACTS` land here
 *   (T020). The 037 register + typed-pending hand-off is owned by `materialize-handoff.ts` (T021).
 */

import type {
  ArtifactDescriptor,
  ArtifactManifest,
  FactRef,
  FactSource,
  ResolvedLayoutView,
  TargetContext,
  TargetRef,
} from "@ever-zero/core";

/** The opaque, generic 037 target id used as the Eve cache namespace (NEVER a product name in 037). */
export const EVE_TARGET_ID: TargetRef = "runtime:eve";

/**
 * An additive enumeration probe a per-concept manifest reads to DISCOVER the present fact keys for a
 * source (036 `ProjectLayout` will expose an enumerator). When the layout view does not provide it,
 * the manifest declares only the always-on root slots — never fabricating per-concept slots (P1).
 */
interface EnumerableLayout extends ResolvedLayoutView {
  list?(source: FactSource): readonly string[];
}

/** Enumerate the present fact keys for a source, or `[]` when the layout cannot enumerate. */
function listFacts(layout: ResolvedLayoutView, source: FactSource): readonly string[] {
  const probe = layout as EnumerableLayout;
  return typeof probe.list === "function" ? probe.list(source) : [];
}

/** Build one descriptor; `sourceFacts` is the EXACT fact subset (never the whole repo). */
function descriptor(
  path: string,
  kind: ArtifactDescriptor["kind"],
  generatorHint: ArtifactDescriptor["generatorHint"],
  required: boolean,
  sourceFacts: readonly FactRef[],
): ArtifactDescriptor {
  return { path, kind, generatorHint, required, sourceFacts };
}

/**
 * Build the Eve `agent/` required-artifacts manifest, PURE over the 037 {@link TargetContext}
 * (presence/shape only — never fact bytes). Always declares the agent entry + instructions + sandbox;
 * per-concept slots (tools/connections/skills, and the root-only channels/schedules) are declared
 * only for facts present in the resolved layout (FR-004; P1 — fabricates nothing).
 */
export function declareEveManifest(ctx: TargetContext): ArtifactManifest {
  const { layout, capabilities } = ctx;
  const artifacts: ArtifactDescriptor[] = [];

  // --- Always-on root artifacts (deterministic; identity is path-derived) ---
  artifacts.push(
    descriptor("agent/agent.ts", "agent-entry", "deterministic", true, [
      { source: "config", key: "agent" },
    ]),
  );
  artifacts.push(
    descriptor("agent/instructions.md", "instructions", "deterministic", true, [
      { source: "instructions", key: "instructions" },
    ]),
  );
  artifacts.push(
    descriptor("agent/sandbox.ts", "sandbox-module", "deterministic", false, [
      { source: "sandbox", key: "sandbox" },
    ]),
  );

  // --- Tools: one typed module per declared tool fact (AI-codegen; downgradable, never upgraded) ---
  for (const key of listFacts(layout, "tool")) {
    artifacts.push(
      descriptor(`agent/tools/${key}.ts`, "tool-module", "ai", false, [
        { source: "tool", key },
      ]),
    );
  }

  // --- Connections: deterministic config wiring per declared MCP/OpenAPI connection fact ---
  for (const key of listFacts(layout, "connection")) {
    artifacts.push(
      descriptor(`agent/connections/${key}.ts`, "connection-module", "deterministic", false, [
        { source: "connection", key },
      ]),
    );
  }

  // --- Skills: VERBATIM copy of SKILL.md (hard zero-translation; never AI-upgraded) ---
  for (const key of listFacts(layout, "skill")) {
    artifacts.push(
      descriptor(`agent/skills/${key}/SKILL.md`, "skill-copy", "copy", false, [
        { source: "skill", key },
      ]),
    );
  }

  // --- Channels: ROOT-ONLY + config-driven. `channel` is NOT a 037 `FactSource`; the enabled
  //     channel set is config-declared (not layout-enumerable from `TargetContext`), so the concrete
  //     per-channel `agent/channels/<n>.ts` modules are wired by the channels-bridge unit (T027) which
  //     reads the resolved config. The manifest declares NO channel slot here — fabricating nothing
  //     for a set it cannot purely derive from the layout (P1; presence-pure). ---

  // --- Schedules: ROOT-ONLY + capability-gated (Ever Zero-fired under subprocess) ---
  if (capabilities.has("schedules")) {
    for (const key of listFacts(layout, "schedule")) {
      artifacts.push(
        descriptor(`agent/schedules/${key}.ts`, "schedule-module", "deterministic", false, [
          { source: "schedule", key },
        ]),
      );
    }
  }

  return { target: EVE_TARGET_ID, artifacts };
}

/**
 * The Eve required-artifacts manifest accessor (the public `EVE_REQUIRED_ARTIFACTS` surface). Exposed
 * as a function over a {@link TargetContext} because the slot set is presence-conditional (channels/
 * schedules/subagents are root-only + opt-in). Delegates to {@link declareEveManifest} (one builder).
 */
export function EVE_REQUIRED_ARTIFACTS(ctx: TargetContext): ArtifactManifest {
  return declareEveManifest(ctx);
}
