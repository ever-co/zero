/**
 * @ever-zero/plugin — phantom-typed EXTENSION POINTS (Backstage-style extension points, §31).
 *
 * An `ExtensionPoint<T>` identifies an ACCUMULATING capability: many contributions coexist and
 * all stay active (§32 Table 15, FR-004). Like `ProviderRef<T>` it carries its item type `T` in a
 * module-private `unique symbol` phantom field, so `reg.get(point).add(item)` is type-checked and
 * a mistyped point or a string key is a compile error, not a runtime miss (FR-002, FR-020).
 *
 * The contribution interfaces a point accumulates are owned by @ever-zero/core (see ./capabilities).
 */

import type {
  CommandContribution,
  MiddlewareContribution,
  ObservabilityContribution,
  ProtocolContribution,
  RenderKitContribution,
  UiSurfaceContribution,
} from './capabilities.js';
import type { SkillContribution, ToolContribution } from './agentic.js';
import type { ChannelKind } from './capabilities.js';
import { assertUsableTokenId } from './tokens.js';

/**
 * Module-private phantom key — distinct from the provider key so a `ProviderRef` and an
 * `ExtensionPoint` are never mutually assignable even at the same `T`. (A provider answers
 * "which one?"; a point answers "what else?" — they must not be confused at the type level.)
 */
declare const __point: unique symbol;

/** A token identifying an ACCUMULATING capability. Many contributions coexist (§32). */
export interface ExtensionPoint<T> {
  /** Stable string id (e.g. "ever.protocol"). Used by the kernel for accumulation + diagnostics. */
  readonly id: string;
  /** Phantom — never present at runtime; gives compile-time inference for the contributed `T`. */
  readonly [__point]: () => T;
}

/**
 * Mint a typed extension point. The caller supplies the contribution type as `<T>` and a stable id.
 * The returned point is FROZEN so its id (the kernel's accumulation key) is immutable after
 * definition, and an unusable id (empty / non-string) is rejected immediately rather than producing
 * a point that can never be addressed. Every existing call passes a non-empty literal, so behavior
 * is unchanged for current callers.
 *
 * @typeParam T - the contribution item type this point accumulates (inferred at the `.add` site).
 * @param id - a stable, unique id; conventionally a dotted namespace (see `TOKEN_ID_PATTERN`).
 * @throws TypeError if `id` is not a non-empty string.
 *
 * @example
 *   export const ProtocolPoint = definePoint<ProtocolContribution>('ever.protocol');
 */
export function definePoint<T>(id: string): ExtensionPoint<T> {
  assertUsableTokenId(id, 'point');
  return Object.freeze({ id }) as ExtensionPoint<T>;
}

// ---------------------------------------------------------------------------
// Known extension points (§32 Table 15). Interfaces owned by @ever-zero/core.
// Names match contracts/plugin-surface.ts exactly so sibling packages line up.
// ---------------------------------------------------------------------------

/** REST/GraphQL/MCP routes — one source projects to every audience (Principle 7). */
export const ProtocolPoint: ExtensionPoint<ProtocolContribution> =
  definePoint<ProtocolContribution>('ever.protocol');

/** Render kits / renderers (Solid/React/Lit). */
export const RenderKitPoint: ExtensionPoint<RenderKitContribution> =
  definePoint<RenderKitContribution>('ever.renderkit');

/** Request-pipeline middleware (h3-style). */
export const MiddlewarePoint: ExtensionPoint<MiddlewareContribution> =
  definePoint<MiddlewareContribution>('ever.middleware');

/** Telemetry exporters fired in the parallel `observe` phase. */
export const ObservabilityPoint: ExtensionPoint<ObservabilityContribution> =
  definePoint<ObservabilityContribution>('ever.observability');

/** CLI commands surfaced at the `0` CLI. */
export const CommandPoint: ExtensionPoint<CommandContribution> =
  definePoint<CommandContribution>('ever.command');

// ---------------------------------------------------------------------------
// Agentic-primitive contribution points (027-agentic-primitives, §48 Table 23).
// Skills and Tools are CONTRIBUTIONS ("what else?", many accumulate, all run) — NOT providers
// (FR-017, §32). A plugin contributes a SKILL.md skill or a tool() / MCP tool that joins the
// render Agent's bounded tool loop (§16b), selected per step by prepareStep. The item types are
// owned by @ever-zero/core (re-exported via ./agentic).
// ---------------------------------------------------------------------------

/** SKILL.md skills the render Agent may load (progressive disclosure, §16b.1). Accumulates; all run. */
export const SkillPoint: ExtensionPoint<SkillContribution> =
  definePoint<SkillContribution>('ever.skill');

/** AI-SDK `tool()` / MCP tools joined to the render tool loop (§16b.3). Accumulates; all run. */
export const ToolPoint: ExtensionPoint<ToolContribution> =
  definePoint<ToolContribution>('ever.tool');

// ---------------------------------------------------------------------------
// Inbound-channel KIND contribution point (038-channels, FR-003).
// Channel KINDS are CONTRIBUTIONS ("what else?" — many accumulate, all run), NOT providers (the
// single-winner `ChannelProvider` selects via the core-owned `ChannelProviderRef`; FR-002). The
// three GENERIC kinds (http | chat-webhook | scheduled — TRANSPORT SHAPES only) register here; opt-in
// plugins add more. The item type `ChannelKind` is owned by @ever-zero/core (re-exported via
// ./capabilities) — the same type the authoritative vendored contract registers at
// docs/specs/038-channels/contracts/channels.ts (`definePoint<ChannelKind>('ever.channel-kind')`),
// never forked (Principle 12). NATIVE-GENERIC: no messaging-product / guest-runtime name (CON-001,
// band 035-042).
// ---------------------------------------------------------------------------

/** Pluggable inbound transport SHAPES (http/chat-webhook/scheduled, …). Accumulates; all run. */
export const ChannelKindPoint: ExtensionPoint<ChannelKind> =
  definePoint<ChannelKind>('ever.channel-kind');

// ---------------------------------------------------------------------------
// Dashboard UI-surface contribution point (048-ui-surface-contributions, FR-003).
// Dashboard PAGES are CONTRIBUTIONS ("what else?" — many accumulate, all stay active), NOT a
// provider. Any plugin (deploy-*, secrets-*, domains, plugin-admin) contributes `{ plugin, pages }`
// here from its `register(reg)`; the optional `@ever-zero/plugin-ui` dashboard collects every
// contribution and folds it into its `DashboardPageRegistry` AFTER the built-in pages (a
// contribution can never shadow an exact built-in route — FR-004/FR-006), under the contributing
// plugin's least-privilege grant (Principle 9). A kernel without the dashboard plugin is unaffected
// (FR-007/FR-009). The item type is SELF-CONTAINED in ./capabilities — no plugin-ui import.
// ---------------------------------------------------------------------------

/** Dashboard pages contributed to the `0 ui` surface (048 FR-003). Accumulates; all stay active. */
export const UiSurfacePoint: ExtensionPoint<UiSurfaceContribution> =
  definePoint<UiSurfaceContribution>('ever.ui-surface');
