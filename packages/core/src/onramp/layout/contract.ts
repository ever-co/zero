/**
 * @ever-zero/core · onramp/layout/contract.ts — the VENDORED authoritative contract surface for the
 * always-on native `ProjectLayoutRef` layout-recognition seam (036-agent-layout-recognition).
 *
 * VENDORED — this is a copy of the AUTHORITATIVE spec contract
 * `docs/specs/036-agent-layout-recognition/contracts/agent-layout-recognition.ts`; THE SPEC COPY IS
 * AUTHORITATIVE. The illustrative type declarations there are realized as live, exported types in
 * `./types.ts` (verbatim authoritative names) and the runtime token is minted with the same
 * `defineToken` machinery every seam uses in `@ever-zero/core/src/tokens.ts` (the spec's `export declare
 * const ProjectLayoutRef: unique symbol` placeholder is realized as the real frozen token there).
 *
 * NATIVE spec => GENERIC phrasing: no product names. The recognized conventions are the generic
 * `ever` / `repo-root` / `filesystem` names only.
 *
 * LOAD-BEARING INVARIANT (FR — read-only recognition): recognition resolves a per-concept source of
 * truth — `ever.yml layout:` > `.ever/` > the single present convention > the `.ever/` default —
 * WITHOUT ever moving, renaming, or "converting" a file; the layout is resolved ONCE at boot
 * (before provider/runtime selection) and then frozen for the process lifetime.
 *
 * This module is the single re-export point for the vendored contract TYPES (so a consumer can
 * `import type { ... } from "@ever-zero/core/onramp"` and get the spec's exact names). PURE — no
 * `node:fs` / `node:path`. The IO-bound `LayoutResolver.detect` implementation lives in
 * @ever-zero/kernel (Constitution Principle 8: @ever-zero/core is IO-free; see ./types.ts header).
 */

export type {
  Convention,
  Concept,
  LocationSource,
  LayoutBinding,
  ProjectLayout,
  DetectResult,
  DetectOptions,
  LayoutResolver,
  LayoutResolution,
  LayoutValue,
  LayoutOverrides,
  Location,
  LayoutEntry,
  ChosenTier,
  LayoutDecision,
  LayoutBindingEvent,
  LayoutResolverCapability,
} from "./types.js";
