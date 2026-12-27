/**
 * Governed client-side execution tier — the PLACEMENT axis layered onto the policy gate.
 *
 * Feature 026-client-execution-tier. Mirrors docs/specs/026-client-execution-tier/contracts/placement.ts
 * and ./data-model.md. Placement is a POLICY CHOICE over one IR/artifact, never a fork: the Agent
 * emits a single cleared artifact and this module decides *where* it runs among three policy-selected
 * places, on a most-trusted-boundary-first ladder (§58.2):
 *   - `server-edge`    — DEFAULT: trusted server (Nitro/Oxc) → inert HTML + Solid islands (FR-004).
 *   - `server-sandbox` — Vercel Sandbox Firecracker microVM — heavy/untrusted server runs (FR-005).
 *   - `client`         — governed client tier: Worker → QuickJS-WASM/SES, opt-in + detected (FR-006).
 *
 * This EXTENDS feature 016-policy-gate (CON-001): it imports that gate's `GatePass` / `SafetyProfile`
 * / `Host` (here the kit's authoritative local copy in ./types) and adds a placement axis; it does
 * NOT fork the gate. The decision is made ONLY over a gate-cleared value (a `GatePass`) — there is no
 * path that places un-cleared output (FR-002, NFR-002): regardless of tier OR placement, nothing
 * executes until policy clears, and nothing client-side runs that the gate did not clear (P6).
 *
 * The concrete client / server sandbox HOSTS are plugins (@ever-zero/plugin-client-sandbox,
 * @ever-zero/plugin-sandbox-vercel, @ever-zero/plugin-client-detect); this module carries only the typed seams
 * (NFR-005) — no vendor (`@vercel/sandbox`, `quickjs-emscripten`, `ses`) is imported here (Constitution
 * P8). The decision is the kit's policy gate placement hook; the runtime wires it into the pipeline.
 *
 * Design anchors: §58 (the gate also decides PLACEMENT), §58.2 (the three places),
 * §9.4 (Worker → QuickJS-WASM/SES boundary; NO iframe; Trusted Types = defense-in-depth),
 * §12.1 (capability detection; server-fallback), §60 ("the client can be a tier"). Constitution
 * P6 (no iframes), P3 (deterministic output across placement), P8 (swappable seams).
 */

import type { GatePass, Host, SafetyProfile } from "./types.js";

// ---- the three policy-selected places (§58.2) ------------------------------

/** WHERE cleared output runs. Ordered most-trusted-boundary-first as a ladder (§58.2). */
export type ExecutionPlacement =
  | "server-edge" // DEFAULT: trusted server (Nitro/Oxc) → inert HTML + Solid islands (FR-004)
  | "server-sandbox" // Vercel Sandbox Firecracker microVM — heavy/untrusted server runs (FR-005)
  | "client"; // governed client tier — Worker → QuickJS-WASM/SES, opt-in + detected (FR-006)

/** The concrete client boundary chosen when placement === 'client' (§9.4). NEVER an iframe (FR-017). */
export type ClientBoundary =
  | "worker" // capability-stripped Web Worker — default for allow-worker (FR-008)
  | "worker-quickjs" // QuickJS-in-WASM inside the Worker; ZERO host capabilities (FR-009)
  | "worker-ses"; // SES Compartment / lockdown() in-realm OCap (FR-009)

// ---- profile extension (§58) ------------------------------

/** Whether and how far the client tier may be used. Default profiles: 'deny' (FR-010). */
export type ClientExecution = "deny" | "allow-worker" | "allow-worker-quickjs";

/**
 * The permitted execution profiles. `sandbox-iframe` is intentionally
 * OMITTED — the no-iframe rule (§9.4, Constitution P6, FR-017) forbids it as a boundary.
 */
export type ExecutionProfileName =
  | "standard"
  | "sandbox-worker"
  | "sandbox-shadowrealm"
  | "isolated-vm";

/** The floor no profile — not even `trusted` — may drop below (NFR-001/002/004, FR-015/017). */
export interface PlacementFloor {
  readonly noIframeEver: true; // §9.4 / P6 / FR-017
  readonly gateBeforeExecution: true; // §58 / NFR-002 — any tier, any placement
  readonly noClientExecOfUnclearedOutput: true; // §58.2 / FR-012 — client never the fallback-of-record
  readonly ladderNeverDowngradesIsolation: true; // FR-015
}

/**
 * The placement axis added to feature 016's SafetyProfile. An EXTENSION, not a redefinition:
 * the banned-pattern / allowlist / budget / SRI fields of `SafetyProfile` are reused as-is
 * (CON-001). Default/built-in profiles MUST set clientExecution: 'deny' (FR-010).
 */
export interface PlacementProfile extends SafetyProfile {
  /** §58, default 'deny'. */
  readonly clientExecution: ClientExecution;
  /** §58 (FR-011). */
  readonly allowedExecutionProfiles: readonly ExecutionProfileName[];
  /** Guarantees no profile — not even `trusted` — may drop below (NFR-001/002/004, FR-015/017). */
  readonly placementFloor: PlacementFloor;
}

// ---- per-request capability detection (§12.1, §34, §60) --------------------

/** The detected per-request signal that marks a request client-eligible. Re-detected per render. */
export interface ClientRuntimeCapabilities {
  readonly worker: boolean; // execution boundary (FR-007/008)
  readonly webgpu: boolean; // client model path (§12.1, §34 Table 4)
  readonly webllm: boolean; // client model path (§12.1, §34)
  readonly promptApi: boolean; // browser built-in Prompt API / Gemini Nano (§12.1)
  readonly trustedTypesEnforced: boolean; // require-trusted-types-for enforced (Chromium) — hardening (FR-013)
  /**
   * Whether the device can instantiate a WASM module (the QuickJS-in-WASM boundary). Optional: when
   * a route requires `allow-worker-quickjs` and this is explicitly `false` (memory pressure / blocked
   * WASM), the ladder MUST fall to `server-edge` — never to a plain Worker (FR-015, edge case). When
   * omitted it is assumed available (the plugin's instantiation is the authoritative check at run time).
   */
  readonly wasm?: boolean;
}

/** Detect a request's client runtime. The detector is a swappable seam (NFR-005). */
export interface ClientRuntimeDetector {
  detect(req: PlacementRequest): ClientRuntimeCapabilities;
}

// ---- the request the decision is made under --------------------------------

/**
 * How a route reacts when the client is eligible but Trusted Types CANNOT be enforced (non-Chromium
 * runtimes today). The default is `'server-fallback'` (FR-021): never run governed client
 * code without the enforcement guarantee — resolve to the server. A route opts into `'proceed'`
 * deliberately to keep execution on the Worker/WASM/SES boundary alone (Trusted Types is
 * defense-in-depth on top of that boundary, §9.4, not the sandbox itself).
 */
export type OnUnenforceableTrustedTypes = "server-fallback" | "proceed";

/**
 * The default for {@link OnUnenforceableTrustedTypes}: `'server-fallback'`. When
 * Trusted Types is unenforceable the safe direction is always toward the server (Constitution P6,
 * FR-021); a route opts into `'proceed'` deliberately, it is never the implicit behavior.
 */
export const DEFAULT_ON_UNENFORCEABLE_TRUSTED_TYPES: OnUnenforceableTrustedTypes = "server-fallback";

/**
 * The declarative opt-in surface (ever.yml). The exact key shape is a SITE-LEVEL default `policy.placement: "proceed" | "server-fallback"` (default the safe
 * `"server-fallback"`) plus a PER-ROUTE override on the same `placement.onUnenforceableTrustedTypes`
 * key. The decider resolves the effective Trusted-Types-unenforceable behavior as
 * `route.placement ?? global policy.placement ?? "server-fallback"`. {@link loadPlacementConfig}
 * validates the `ever.yml` `policy.placement` block + a route override into the in-code shapes this
 * opt-in carries; absence ⇒ the safe default on both axes.
 */
export interface PlacementOptIn {
  /** 'auto' = let the decision pick; default behaves as server. */
  readonly placement: ExecutionPlacement | "auto";
  /** the named SafetyProfile to apply (e.g. 'strict'). */
  readonly profile: string;
  /**
   * Per-route policy for the Trusted-Types-unenforceable case, resolved from the route's ever.yml
   * `placement.onUnenforceableTrustedTypes` override (FR-020). OMITTED here ⇒ the decider falls to the
   * SITE-LEVEL `policy.placement` default and then to {@link DEFAULT_ON_UNENFORCEABLE_TRUSTED_TYPES}
   * (`'server-fallback'`); a route sets `'proceed'` to run on the Worker/WASM/SES boundary anyway
   * (FR-013/021). {@link resolvePlacementOnUnenforceableTrustedTypes} computes the effective value.
   */
  readonly onUnenforceableTrustedTypes?: OnUnenforceableTrustedTypes;
}

export type ServerSandboxJob = "build-step" | "data-transform" | "eval-harness";

/** The route/output-mode opt-in + context the decision is made under (FR-006, FR-020). */
export interface PlacementRequest {
  readonly routeId: string;
  readonly clientId: string;
  /** the route/output-mode opt-in, read from ever.yml (declarative, FR-020). */
  readonly optIn: PlacementOptIn;
  /** the kind of work, when it is a server-side execution (selects server-sandbox). */
  readonly job?: ServerSandboxJob;
  /**
   * The execution profile the cleared output REQUIRES. Refused the client tier if
   * absent from the profile's `allowedExecutionProfiles` (FR-011). Defaults to 'standard'.
   */
  readonly requiredExecutionProfile?: ExecutionProfileName;
}

// ---- the declarative placement config (ever.yml `policy.placement`) ----------
// FR-020 (resolved): a SITE-LEVEL default `policy.placement` PLUS a per-route
// override. Read as DATA, validated into the in-code shapes the decider consumes (Constitution P1).

/** Thrown when a declarative `policy.placement` block is malformed (fail loud, never mis-configure). */
export class PlacementConfigError extends Error {
  constructor(message: string) {
    super(`@ever-zero/kit-html: invalid placement policy — ${message}`);
    this.name = "PlacementConfigError";
  }
}

/**
 * The fully-loaded site-level placement policy the runtime threads into per-route decisions. The
 * SITE-LEVEL default for the Trusted-Types-unenforceable case (FR-020/FR-021); absence ⇒ the safe
 * {@link DEFAULT_ON_UNENFORCEABLE_TRUSTED_TYPES} (`'server-fallback'`).
 */
export interface LoadedPlacementConfig {
  /**
   * The site-wide default for {@link OnUnenforceableTrustedTypes}, read from `ever.yml`
   * `policy.placement.onUnenforceableTrustedTypes` (a route override wins over it, FR-020). Defaults
   * to `'server-fallback'` (the safe value) when the block — or the key — is absent.
   */
  readonly onUnenforceableTrustedTypes: OnUnenforceableTrustedTypes;
}

/** The legal {@link OnUnenforceableTrustedTypes} enum members (for validation). */
const ON_UNENFORCEABLE_VALUES: readonly OnUnenforceableTrustedTypes[] = ["server-fallback", "proceed"];

function isPlacementObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A short, log-safe rendering of an unexpected value for an error message. */
function describePlacement(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "an array";
  return typeof value;
}

/**
 * Validate + parse a single `onUnenforceableTrustedTypes` value, or fall back to the safe default
 * when it is absent (`undefined`/`null`). A present-but-illegal value fails LOUD with a typed
 * {@link PlacementConfigError} rather than silently degrading the policy.
 */
function parseOnUnenforceable(raw: unknown, label: string): OnUnenforceableTrustedTypes {
  if (raw === undefined || raw === null) return DEFAULT_ON_UNENFORCEABLE_TRUSTED_TYPES;
  if (typeof raw !== "string" || !ON_UNENFORCEABLE_VALUES.includes(raw as OnUnenforceableTrustedTypes)) {
    throw new PlacementConfigError(
      `${label} must be ${ON_UNENFORCEABLE_VALUES.map((v) => `"${v}"`).join(" or ")} (got ${describePlacement(raw)}).`,
    );
  }
  return raw as OnUnenforceableTrustedTypes;
}

/**
 * Load + validate the SITE-LEVEL `ever.yml` `policy.placement` block (FR-020) into the in-code
 * {@link LoadedPlacementConfig} the runtime threads into per-route decisions.
 *
 * Behavior:
 *  - ABSENCE (`undefined` / `null`, or an absent `onUnenforceableTrustedTypes` key) ⇒ the safe
 *    {@link DEFAULT_ON_UNENFORCEABLE_TRUSTED_TYPES} (`'server-fallback'`) — a regression-safe no-op
 *    for deployments that declare no `policy.placement` block.
 *  - A WELL-FORMED block loads the declared default verbatim (`"proceed"` or `"server-fallback"`).
 *  - A MALFORMED block (non-object, or an illegal `onUnenforceableTrustedTypes`) throws a typed
 *    {@link PlacementConfigError} at load time — fail loud, never silently mis-configure.
 *
 * Pure validation over a parsed object (the YAML/JSON parse is the caller's concern); creds-free.
 *
 * @param raw the parsed `policy.placement` block (an object), or `undefined`/`null` for "no config".
 */
export function loadPlacementConfig(raw: unknown): LoadedPlacementConfig {
  if (raw === undefined || raw === null) {
    return { onUnenforceableTrustedTypes: DEFAULT_ON_UNENFORCEABLE_TRUSTED_TYPES };
  }
  if (!isPlacementObject(raw)) {
    throw new PlacementConfigError(
      `the policy.placement block must be an object (got ${describePlacement(raw)}).`,
    );
  }
  return {
    onUnenforceableTrustedTypes: parseOnUnenforceable(
      raw["onUnenforceableTrustedTypes"],
      "policy.placement.onUnenforceableTrustedTypes",
    ),
  };
}

// ---- the per-route declarative opt-in (ever.yml `execution:` block) -----------
// FR-018/FR-019/FR-020 (resolved): a route/output-mode opts into a non-default
// execution tier via a declarative `execution:` block, validated against
// docs/specs/026-client-execution-tier/contracts/placement-policy.schema.json. This is the SELECTION
// surface only (the full ever.yml schema is the scaffold's concern); read as DATA, never executed
// (Constitution P1). Absence ⇒ the server-edge default with client execution denied (FR-004/FR-010).

/** The legal {@link ExecutionPlacement} | 'auto' opt-in values (schema `execution.placement` enum). */
const EXECUTION_PLACEMENT_VALUES: readonly (ExecutionPlacement | "auto")[] = [
  "auto",
  "server-edge",
  "server-sandbox",
  "client",
];

/** The legal {@link ClientExecution} values (schema `execution.clientExecution` enum). */
const CLIENT_EXECUTION_VALUES: readonly ClientExecution[] = ["deny", "allow-worker", "allow-worker-quickjs"];

/** The legal named base SafetyProfiles a route may select (schema `execution.profile` enum). */
const PLACEMENT_PROFILE_NAMES: readonly string[] = ["strict", "balanced", "trusted"];

/** The legal {@link ExecutionProfileName} members (schema `execution.allowedExecutionProfiles` items). */
const EXECUTION_PROFILE_NAMES: readonly ExecutionProfileName[] = [
  "standard",
  "sandbox-worker",
  "sandbox-shadowrealm",
  "isolated-vm",
];

/**
 * The fully-parsed per-route `execution:` opt-in the runtime threads into the placement decision
 * (FR-020). It carries BOTH halves the decider consumes over a gate-cleared plan:
 *  - {@link optIn} — the {@link PlacementOptIn} (placement + named profile + the TT-unenforceable
 *    override) that populates {@link PlacementRequest.optIn}; and
 *  - the per-route profile RAISE (`clientExecution` + `allowedExecutionProfiles`) the schema permits
 *    over the named base profile ("this key may RAISE it for an opted-in route, never below the
 *    profile's own checks"), so a route that declares `clientExecution: allow-worker-quickjs` actually
 *    reaches the client tier rather than the built-in default-deny (FR-010/FR-011).
 *
 * The values here are the AUTHORITATIVE declarative source; the runtime maps them onto a
 * {@link PlacementProfile} + {@link PlacementRequest} without re-deciding anything. Absence of a key ⇒
 * the safe default (server-edge, deny, `['standard']`), so a route that declares only `placement`
 * is byte-for-byte the prior behaviour on every unset axis.
 */
export interface LoadedRoutePlacement {
  /** The opt-in threaded into {@link PlacementRequest.optIn} (FR-006/FR-020). */
  readonly optIn: PlacementOptIn;
  /**
   * The client-execution level this route RAISES the named profile to (schema default `'deny'`). The
   * runtime applies it over the resolved base {@link PlacementProfile} so the decider sees the raised
   * level; `'deny'` leaves the default-deny profile unchanged (FR-010).
   */
  readonly clientExecution: ClientExecution;
  /**
   * The execution profiles this route allowlists (schema default `['standard']`). Threaded onto the
   * per-route {@link PlacementProfile.allowedExecutionProfiles} so `requiredExecutionProfile` can be
   * matched (FR-011). Frozen; never an iframe boundary (unrepresentable in the type, FR-017).
   */
  readonly allowedExecutionProfiles: readonly ExecutionProfileName[];
}

/** Validate one string field against an enum, or fall back to a default when absent. */
function parseEnum<T extends string>(
  raw: unknown,
  legal: readonly T[],
  label: string,
  fallback: T,
): T {
  if (raw === undefined || raw === null) return fallback;
  if (typeof raw !== "string" || !legal.includes(raw as T)) {
    throw new PlacementConfigError(
      `${label} must be ${legal.map((v) => `"${v}"`).join(" or ")} (got ${describePlacement(raw)}).`,
    );
  }
  return raw as T;
}

/** Validate + freeze the `allowedExecutionProfiles` array, or fall back to the schema default. */
function parseAllowedExecutionProfiles(raw: unknown): readonly ExecutionProfileName[] {
  if (raw === undefined || raw === null) return Object.freeze<ExecutionProfileName[]>(["standard"]);
  if (!Array.isArray(raw)) {
    throw new PlacementConfigError(
      `execution.allowedExecutionProfiles must be an array (got ${describePlacement(raw)}).`,
    );
  }
  const out: ExecutionProfileName[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || !EXECUTION_PROFILE_NAMES.includes(item as ExecutionProfileName)) {
      throw new PlacementConfigError(
        `execution.allowedExecutionProfiles[] must each be one of ${EXECUTION_PROFILE_NAMES.map((v) => `"${v}"`).join(", ")} (got ${describePlacement(item)}).`,
      );
    }
    if (!out.includes(item as ExecutionProfileName)) out.push(item as ExecutionProfileName); // uniqueItems
  }
  return Object.freeze(out);
}

/**
 * Load + validate a single route's declarative `execution:` opt-in block (FR-018/FR-019/FR-020) into
 * the in-code {@link LoadedRoutePlacement} the runtime threads into the placement decision. Mirrors
 * `docs/specs/026-client-execution-tier/contracts/placement-policy.schema.json`.
 *
 * Behavior (matches the schema's `required` / `default` / conditional rules):
 *  - ABSENCE (`undefined` / `null`) ⇒ the safe default — server-edge placement, client execution
 *    denied, `['standard']` allowlisted (FR-004/FR-010) — a regression-safe no-op for routes with no
 *    `execution:` block.
 *  - `placement` is REQUIRED when a block is present (schema `required: ['placement']`); it must be one
 *    of `auto | server-edge | server-sandbox | client`.
 *  - When `placement` is `'client'`, `profile` is REQUIRED (schema conditional) so `clientExecution` +
 *    `allowedExecutionProfiles` resolve over a named base profile (FR-010/FR-011).
 *  - `allow-worker-quickjs` REQUIRES a `sandbox-worker` in `allowedExecutionProfiles` (schema
 *    conditional, FR-009/FR-011) — enforced loud rather than silently admitting an unbacked opt-in.
 *  - Any MALFORMED field (non-object block, illegal enum, non-array allowlist) throws a typed
 *    {@link PlacementConfigError} at load time — fail loud, never silently mis-configure.
 *
 * Pure validation over a parsed object (the YAML/JSON parse is the caller's concern); creds-free.
 *
 * @param raw the parsed `execution:` block (an object), or `undefined`/`null` for "no opt-in".
 */
export function loadRoutePlacement(raw: unknown): LoadedRoutePlacement {
  if (raw === undefined || raw === null) {
    return {
      optIn: { placement: "server-edge", profile: "strict" },
      clientExecution: "deny",
      allowedExecutionProfiles: Object.freeze<ExecutionProfileName[]>(["standard"]),
    };
  }
  if (!isPlacementObject(raw)) {
    throw new PlacementConfigError(
      `the execution block must be an object (got ${describePlacement(raw)}).`,
    );
  }
  if (raw["placement"] === undefined || raw["placement"] === null) {
    throw new PlacementConfigError("execution.placement is required.");
  }
  const placement = parseEnum(
    raw["placement"],
    EXECUTION_PLACEMENT_VALUES,
    "execution.placement",
    "server-edge",
  );
  // A named base profile is REQUIRED when the client tier is targeted (schema conditional): without
  // it clientExecution + allowedExecutionProfiles have no base profile to raise (FR-010/FR-011).
  if (placement === "client" && (raw["profile"] === undefined || raw["profile"] === null)) {
    throw new PlacementConfigError(
      'execution.profile is required when execution.placement is "client".',
    );
  }
  const profile = parseEnum(raw["profile"], PLACEMENT_PROFILE_NAMES, "execution.profile", "strict");
  const clientExecution = parseEnum(
    raw["clientExecution"],
    CLIENT_EXECUTION_VALUES,
    "execution.clientExecution",
    "deny",
  );
  const allowedExecutionProfiles = parseAllowedExecutionProfiles(raw["allowedExecutionProfiles"]);
  // allow-worker-quickjs demands a sandbox-worker in the allowlist (schema conditional, FR-009/FR-011).
  if (clientExecution === "allow-worker-quickjs" && !allowedExecutionProfiles.includes("sandbox-worker")) {
    throw new PlacementConfigError(
      'execution.clientExecution "allow-worker-quickjs" requires "sandbox-worker" in execution.allowedExecutionProfiles.',
    );
  }
  const onUnenforceable = parseOnUnenforceable(
    raw["onUnenforceableTrustedTypes"],
    "execution.onUnenforceableTrustedTypes",
  );
  const optIn: PlacementOptIn =
    // Only carry the TT override when the route DECLARED one, so an absent key defers to the
    // site-level `policy.placement` default in the decider (the three-level ladder, FR-020).
    raw["onUnenforceableTrustedTypes"] === undefined || raw["onUnenforceableTrustedTypes"] === null
      ? { placement, profile }
      : { placement, profile, onUnenforceableTrustedTypes: onUnenforceable };
  return { optIn, clientExecution, allowedExecutionProfiles };
}

/**
 * Resolve the EFFECTIVE Trusted-Types-unenforceable behavior for one route (FR-020), composing the
 * two declarative axes:
 *
 *   `route.onUnenforceableTrustedTypes ?? global policy.placement ?? "server-fallback"`
 *
 * i.e. a PER-ROUTE override wins; absent it the SITE-LEVEL `policy.placement` default applies; absent
 * BOTH the safe {@link DEFAULT_ON_UNENFORCEABLE_TRUSTED_TYPES} (`'server-fallback'`) is used. This is
 * the single resolution point both the decider (via {@link createPlacementDecider}) and any caller
 * that wants the effective value share — so the precedence is defined in exactly one place.
 *
 * @param routeOverride the route's own opt-in value (from its `placement.onUnenforceableTrustedTypes`).
 * @param siteDefault   the loaded site-level default (from {@link loadPlacementConfig}); OPTIONAL —
 *                      omitting it is equivalent to the safe default, so the function is total even
 *                      when no `policy.placement` block was loaded.
 */
export function resolvePlacementOnUnenforceableTrustedTypes(
  routeOverride: OnUnenforceableTrustedTypes | undefined,
  siteDefault?: OnUnenforceableTrustedTypes,
): OnUnenforceableTrustedTypes {
  return routeOverride ?? siteDefault ?? DEFAULT_ON_UNENFORCEABLE_TRUSTED_TYPES;
}

// ---- the decision -----------------------------------------------------------

/** Why a placement / boundary was chosen or downgraded (drives PlacementEvent, FR-016). */
export type PlacementReason =
  | "default-server" // FR-004, acceptance #1
  | "heavy-server-run" // FR-005, acceptance #2
  | "client-eligible" // FR-006, acceptance #3
  | "denied-by-profile" // FR-010/012, acceptance #6
  | "profile-not-allowlisted" // FR-011, acceptance #7
  | "no-runtime-detected" // FR-006, acceptance #4
  | "capability-unavailable" // FR-015, edge case
  | "trusted-types-unenforceable"; // FR-013/020/021, acceptance #8 — RESOLVED: a SITE-LEVEL `policy.placement` default (safe `server-fallback`) PLUS a per-route override to `proceed` (loadPlacementConfig + resolvePlacementOnUnenforceableTrustedTypes)

/**
 * The post-gate decision. Constructed ONLY from a `GatePass` (proof the gate ran first) — there is
 * no overload over a GateReject or raw output (FR-002, NFR-002). Placement changes WHERE projection
 * runs, never WHAT it produces (determinism preserved across placement, FR-019, P3).
 */
export interface PlacementDecision {
  readonly placement: ExecutionPlacement;
  /** present iff placement === 'client' (FR-008). */
  readonly boundary?: ClientBoundary;
  readonly reason: PlacementReason;
  /** the gate-cleared input this decision was made over. */
  readonly cleared: GatePass;
}

// ---- the seam ---------------------------------------------------------------

export interface PlacementDecider {
  /**
   * Decide WHERE the cleared output runs (FR-001). MUST:
   *  - accept only a GatePass (FR-002, NFR-002);
   *  - default to 'server-edge' (FR-004);
   *  - select 'client' ONLY when the profile's clientExecution !== 'deny', the required
   *    execution profile is in allowedExecutionProfiles, AND caps report a runtime (FR-006/010/11);
   *  - escalate the client boundary up the ladder only — never downgrade isolation; on a missing
   *    boundary fall back to 'server-edge' (FR-015);
   *  - emit a PlacementEvent on any refusal/downgrade and resolve to 'server-edge' (FR-012/16).
   */
  decide(
    cleared: GatePass,
    profile: PlacementProfile,
    caps: ClientRuntimeCapabilities,
    req: PlacementRequest,
  ): PlacementDecision;
}

// ---- the sandbox host seams (concrete backends are plugins, NFR-005) -------
// NFR-005 RESOLVED: the SandboxProvider seam decision is MADE. The DEFAULT server
// sandbox backend is the OSS `node:vm` bounded isolate (a Node built-in, owned by `@ever-zero/core`'s
// `createDefaultSandboxProvider` / `createDefaultServerSandbox`); the OSS opt-ins are QuickJS-WASM + SES;
// the COMMERCIAL `@vercel/sandbox` (Firecracker microVM) is OPT-IN ONLY, never the default. This is the
// OSS-ONLY-DEFAULTS standing rule: every Ever Zero default must be fully OSS; commercial software is opt-in
// only (project rule). The contract is also EXPANDED with optional resource-limit + lifecycle hooks.

/**
 * The named server-sandbox backends behind the {@link ServerSandbox} seam (NFR-005). Mirrors
 * `@ever-zero/core`'s `ServerSandboxBackend`. The backend is ABSTRACTED — not a fixed `@vercel/sandbox`
 * dependency — so a deployment swaps a heavier backend in when provisioned. `'node:vm'` is the LOCKED
 * OSS DEFAULT ({@link DEFAULT_SERVER_SANDBOX_BACKEND}); `'vercel-sandbox'` is COMMERCIAL + OPT-IN ONLY.
 * Open union so a custom backend is valid without forking the contract (Principle 8).
 */
export type ServerSandboxBackend =
  | "node:vm" // LOCKED OSS default — Node built-in bounded isolate, creds-free, always available
  | "quickjs-wasm" // OSS opt-in — QuickJS-in-WASM separate realm; zero injected capabilities
  | "ses" // OSS opt-in — SES Compartment / lockdown() in-realm OCap
  | "vercel-sandbox" // COMMERCIAL opt-in ONLY — Vercel Sandbox Firecracker microVM; never a default
  | "isolated-vm" // OSS opt-in — isolated-vm native isolate
  | "e2b" // opt-in — E2B sandbox
  | (string & {});

/**
 * The LOCKED DEFAULT server-sandbox backend (OSS-only-defaults rule): `'node:vm'` —
 * the fully-OSS, creds-free bounded isolate `@ever-zero/core` provides. A heavier backend (the COMMERCIAL
 * `@vercel/sandbox` opt-in, or an OSS `isolated-vm`/E2B opt-in) is selected ONLY when its dependency is
 * installed + provisioned (NFR-005); it is NEVER auto-selected and NEVER the default.
 */
export const DEFAULT_SERVER_SANDBOX_BACKEND: ServerSandboxBackend = "node:vm";

/**
 * OPTIONAL resource limits a {@link ServerSandbox} backend MAY honor (NFR-005 contract expansion). Mirrors `@ever-zero/core`'s `SandboxLimits`. EVERY field is optional, so an existing
 * implementer that supplies NO limits is unaffected — this widens the contract additively. A backend
 * honors the limits its substrate supports and reports a breach as `terminated` ({@link ServerSandboxResult}).
 */
export interface SandboxLimits {
  /** Memory ceiling for the run (MiB). Honored by a backend that can bound memory (microVM / isolate). */
  readonly memoryMb?: number;
  /** CPU-time ceiling (ms of CPU, distinct from wall-clock). Honored where the substrate exposes it. */
  readonly cpuMs?: number;
  /** Hard WALL-CLOCK timeout (ms). The OSS `node:vm` default maps this onto its hard timeout. */
  readonly timeoutMs?: number;
  /** Cap on bytes the run may emit; output past it is truncated and the run is `terminated`. */
  readonly maxOutputBytes?: number;
}

/**
 * The server-sandbox host for heavy/untrusted server runs (§58.2). Swappable (NFR-005).
 *
 * DEFAULT (OSS-only-defaults rule): the OSS `node:vm` bounded isolate ({@link DEFAULT_SERVER_SANDBOX_BACKEND})
 * — `@ever-zero/core`'s `createDefaultServerSandbox`. The OSS opt-ins are QuickJS-WASM + SES; the COMMERCIAL
 * `@vercel/sandbox` Firecracker backend is OPT-IN ONLY, selected ONLY when installed + provisioned, never
 * the default. `backend` widens to {@link ServerSandboxBackend} so a swapped-in backend reports its real name.
 *
 * CONTRACT EXPANSION: OPTIONAL resource-limit + lifecycle hooks — `limits`, an optional
 * `limits` arg on `run`, and `setup?()`/`teardown?()`. All OPTIONAL, so any implementer satisfies the
 * widened contract unchanged.
 */
export interface ServerSandbox {
  /** The active backend (NFR-005). LOCKED OSS default `node:vm` ({@link DEFAULT_SERVER_SANDBOX_BACKEND}). */
  readonly backend: ServerSandboxBackend;
  /** OPTIONAL default {@link SandboxLimits} applied when a `run` call does not override them (NFR-005 expansion). */
  readonly limits?: SandboxLimits;
  /**
   * Run cleared code in the sandbox with the egress firewall locked to `egressAllow` (the profile
   * network allowlist) and a hard timeout, torn down after the run (FR-005). `opts.limits` is OPTIONAL:
   * a backend honors as many {@link SandboxLimits} as its substrate supports (the `node:vm` default maps
   * `limits.timeoutMs` onto its hard timeout + enforces `limits.maxOutputBytes`). Existing callers that
   * pass only `{ egressAllow, hardTimeoutMs }` are unaffected.
   */
  run(
    cleared: GatePass,
    opts: {
      readonly egressAllow: readonly Host[];
      readonly hardTimeoutMs: number;
      readonly limits?: SandboxLimits;
    },
  ): Promise<ServerSandboxResult>;
  /** OPTIONAL one-time setup hook (NFR-005 expansion) — provision/warm the backend; safe to omit (the `node:vm` default needs none). */
  setup?(): Promise<void>;
  /** OPTIONAL teardown/dispose hook (NFR-005 expansion) — release backend resources held across runs; safe to omit. */
  teardown?(): Promise<void>;
}

/**
 * A FACTORY seam that constructs a {@link ServerSandbox} for a deployment (NFR-005 expansion). Mirrors
 * `@ever-zero/core`'s `SandboxProvider` — the "SandboxProvider" the prior marker referred to. The DEFAULT
 * provider yields the OSS `node:vm` sandbox; a plugin provider yields its own backend (QuickJS-WASM/SES
 * OSS opt-ins, or the COMMERCIAL `@vercel/sandbox` opt-in) ONLY when selected + provisioned.
 */
export interface SandboxProvider {
  /** The backend this provider constructs (NFR-005). The DEFAULT provider's is `node:vm` (OSS). */
  readonly backend: ServerSandboxBackend;
  /** Construct the {@link ServerSandbox}, optionally seeding its default {@link SandboxLimits}. */
  create(defaultLimits?: SandboxLimits): ServerSandbox;
}

export interface ServerSandboxResult {
  readonly ok: boolean;
  /** true iff the run hit the hard timeout, a honored {@link SandboxLimits} cap, or the egress firewall — reported, never trusted. */
  readonly terminated: boolean;
}

/**
 * The client execution boundary (§9.4). Worker is the default; QuickJS-WASM and SES are the
 * untrusted-code escalations. The QuickJS guest gets ZERO injected host capabilities (no host
 * fetch) (FR-009). An iframe MUST NOT appear here under any circumstance (FR-017, P6).
 */
export interface ClientSandbox {
  readonly boundary: ClientBoundary;
  /** Worker invariants (FR-008). */
  readonly worker: {
    readonly noDom: true;
    readonly noCookies: true;
    readonly connectSrc: readonly string[];
    readonly postMessageAllow: readonly string[];
  };
  /** QuickJS-WASM invariants (FR-009): nothing is injected; no host fetch. */
  readonly quickjs?: { readonly injectedCapabilities: readonly never[]; readonly hostFetch: false };
  /** SES invariant (FR-009): lockdown() applied before any guest runs. */
  readonly ses?: { readonly lockdownApplied: true };
  /** portable defense-in-depth on top — NOT the sandbox (FR-013). */
  readonly hardening: {
    readonly cspNonce: true;
    readonly trustedTypes: "chromium-enforced-only";
    readonly shadowDom: true;
  };
  /**
   * Execute cleared, already-compiled/declarative output in the boundary. NEVER transpiles
   * in-browser, resolves runtime-npm, or hydrates Preact (FR-018, CON-002).
   */
  execute(cleared: GatePass): Promise<void>;
}

// ---- observability ----------------------------------------------------------

/** A traced downgrade/refusal of client execution — not a silent failure (FR-016, §12.1). */
export interface PlacementEvent {
  readonly kind: "placement-downgrade" | "placement-refused";
  readonly reason: PlacementReason;
  readonly resolvedTo: ExecutionPlacement; // 'server-edge' for a downgrade (FR-012, NFR-004)
  readonly routeId: string;
  readonly clientId: string;
  readonly at: string; // ISO
}

/** Receives placement downgrades / refusals for telemetry (FR-016, §12.1). */
export type PlacementEventSink = (event: PlacementEvent) => void;

// ---- the placement floor (shared, identical across every profile) -----------

/**
 * The placement floor — IDENTICAL across strict/balanced/trusted (FR / edge case "over-trust").
 * `trusted` relaxes CHECKS, never the floor (NFR-001/002/004, FR-015/017).
 */
export const PLACEMENT_FLOOR: PlacementFloor = Object.freeze({
  noIframeEver: true,
  gateBeforeExecution: true,
  noClientExecOfUnclearedOutput: true,
  ladderNeverDowngradesIsolation: true,
});

// ---- the placement gate (THIS feature's decision logic) ---------------------

/**
 * Map a `clientExecution` policy + required boundary to the concrete client boundary, escalating
 * up the trust ladder only. Returns `undefined` when the device cannot supply the required boundary
 * (the ladder then falls to `server-edge`, NEVER a weaker client boundary, FR-015).
 */
function resolveClientBoundary(
  clientExecution: ClientExecution,
  caps: ClientRuntimeCapabilities,
): ClientBoundary | undefined {
  if (!caps.worker) return undefined; // no execution boundary at all → server fallback (FR-006)
  if (clientExecution === "allow-worker-quickjs") {
    // Untrusted code REQUIRES the QuickJS-WASM (or SES) boundary; a plain Worker is a downgrade and
    // is refused (FR-015). If WASM cannot be instantiated, fall to the server — NEVER to a plain
    // Worker (the ladder only escalates trust or falls out to the server).
    if (caps.wasm === false) return undefined;
    return "worker-quickjs";
  }
  if (clientExecution === "allow-worker") return "worker";
  // Defense-in-depth: `resolveClientBoundary` is only called for a CLIENT-eligible request whose
  // profile.clientExecution is already allow-worker(-quickjs) — the caller handles 'deny' (and the
  // not-opted-in cases) BEFORE reaching here, so no real call arrives with 'deny'. Kept for totality.
  /* v8 ignore next */
  return undefined; // 'deny' handled by the caller before reaching here
}

/**
 * Options for the placement decider — the observable sink + the clock (for deterministic events
 * in tests) + the SITE-LEVEL placement config + an OPTIONAL decider-level pin of the
 * Trusted-Types-unenforceable policy.
 *
 * The effective Trusted-Types-unenforceable behavior resolves on a THREE-LEVEL ladder (FR-020),
 * most-specific-first: a decider-level `fallbackWhenTrustedTypesUnenforceable` PIN (when set) wins
 * over everything; else `req.optIn.onUnenforceableTrustedTypes` (the PER-ROUTE override) wins over
 * the SITE-LEVEL {@link placementConfig} default, which in turn wins over the hard-coded safe
 * {@link DEFAULT_ON_UNENFORCEABLE_TRUSTED_TYPES} (`'server-fallback'`) — i.e.
 * `route ?? global policy.placement ?? "server-fallback"`, via
 * {@link resolvePlacementOnUnenforceableTrustedTypes}.
 */
export interface PlacementOptions {
  /** Telemetry sink for downgrades / refusals (FR-016, NFR — observability). */
  readonly onEvent?: PlacementEventSink;
  /** Clock injection for deterministic placement events. */
  readonly now?: () => Date;
  /**
   * The SITE-LEVEL placement default, loaded from `ever.yml` `policy.placement` (FR-020) via {@link loadPlacementConfig}. Supplies the global default for the
   * Trusted-Types-unenforceable case when a route declares no override of its own; OMITTED ⇒ the safe
   * {@link DEFAULT_ON_UNENFORCEABLE_TRUSTED_TYPES} (`'server-fallback'`). A per-route override
   * (`req.optIn.onUnenforceableTrustedTypes`) wins over this; the decider-level
   * {@link fallbackWhenTrustedTypesUnenforceable} PIN wins over both.
   */
  readonly placementConfig?: LoadedPlacementConfig;
  /**
   * OPTIONAL decider-level PIN of the Trusted-Types-unenforceable policy (FR-013/021, acceptance #8).
   * The behavior is configured declaratively via a SITE-LEVEL `policy.placement` default
   * ({@link placementConfig}) PLUS a PER-ROUTE override (the opt-in's
   * {@link PlacementOptIn.onUnenforceableTrustedTypes}); both default to
   * {@link DEFAULT_ON_UNENFORCEABLE_TRUSTED_TYPES} = `'server-fallback'` — when Trusted Types is
   * unenforceable the placement falls back to the server rather than proceeding on the
   * Worker/WASM/SES boundary alone. This boolean lets a host PIN the policy for ALL routes a decider
   * serves, OVERRIDING both the per-route override and the site-level default:
   *   - `true`  — always server-fallback when Trusted Types is unenforceable;
   *   - `false` — always proceed (the boundary still governs; Trusted Types is defense-in-depth, §9.4);
   *   - `undefined` (default) — defer to `route ?? global policy.placement ?? 'server-fallback'`.
   */
  readonly fallbackWhenTrustedTypesUnenforceable?: boolean;
}

/**
 * The kit's PLACEMENT GATE — the policy gate decision that picks WHERE cleared output runs.
 *
 * This is the placement axis the policy gate (016) gains in v2: after the gate clears (a `GatePass`),
 * placement runs. It is TOTAL and floor-bound: it defaults to `server-edge`, only ever escalates the
 * client boundary up the ladder (FR-015), refuses the client tier on deny / not-allowlisted /
 * no-runtime / missing-boundary (emitting a `PlacementEvent` and resolving to `server-edge`,
 * FR-012/016), and never opens a path around the gate (it is constructed only over a `GatePass`).
 */
export function createPlacementDecider(options: PlacementOptions = {}): PlacementDecider {
  const now = options.now ?? (() => new Date());

  function emit(
    kind: PlacementEvent["kind"],
    reason: PlacementReason,
    req: PlacementRequest,
  ): void {
    options.onEvent?.({
      kind,
      reason,
      resolvedTo: "server-edge",
      routeId: req.routeId,
      clientId: req.clientId,
      at: now().toISOString(),
    });
  }

  function server(cleared: GatePass, reason: PlacementReason): PlacementDecision {
    return { placement: "server-edge", reason, cleared };
  }

  return {
    decide(
      cleared: GatePass,
      profile: PlacementProfile,
      caps: ClientRuntimeCapabilities,
      req: PlacementRequest,
    ): PlacementDecision {
      // Server-side execution work (build/transform/eval) goes to the Firecracker microVM (FR-005).
      if (req.job) {
        return { placement: "server-sandbox", reason: "heavy-server-run", cleared };
      }

      // Default-deny: nothing runs client-side unless the gate explicitly allows it (FR-010/012).
      if (profile.clientExecution === "deny") {
        // Only the absence of an opt-in is the "pure default"; an explicit deny is a refusal.
        if (req.optIn.placement === "client") {
          emit("placement-refused", "denied-by-profile", req);
          return server(cleared, "denied-by-profile");
        }
        return server(cleared, "default-server");
      }

      // The client tier is opt-in per route/output-mode (FR-006).
      if (req.optIn.placement !== "client" && req.optIn.placement !== "auto") {
        return server(cleared, "default-server");
      }

      // The required execution profile MUST be in the allowlist (FR-011).
      const required = req.requiredExecutionProfile ?? "standard";
      if (!profile.allowedExecutionProfiles.includes(required)) {
        emit("placement-refused", "profile-not-allowlisted", req);
        return server(cleared, "profile-not-allowlisted");
      }

      // A client runtime MUST be detected (FR-006/007); absent it, fall back to the server (FR-006).
      if (!caps.worker) {
        emit("placement-downgrade", "no-runtime-detected", req);
        return server(cleared, "no-runtime-detected");
      }

      // The ladder only escalates trust or falls to the server (FR-015).
      const boundary = resolveClientBoundary(profile.clientExecution, caps);
      if (!boundary) {
        emit("placement-downgrade", "capability-unavailable", req);
        return server(cleared, "capability-unavailable");
      }

      // Trusted Types is defense-in-depth, not the sandbox (FR-013/021). FR-020: when
      // it CANNOT be enforced, do NOT run governed client code without the enforcement guarantee — the
      // DEFAULT is to fall back to the server. The behavior is configured declaratively on a THREE-
      // LEVEL ladder: a PER-ROUTE override (`req.optIn.onUnenforceableTrustedTypes`) wins over the
      // SITE-LEVEL `policy.placement` default (`options.placementConfig`), which wins over the safe
      // hard default ('server-fallback') — i.e. `route ?? global ?? "server-fallback"`. A decider-
      // level `fallbackWhenTrustedTypesUnenforceable` boolean, when set, PINS the policy for ALL
      // routes, overriding the whole ladder.
      if (!caps.trustedTypesEnforced) {
        const effectivePolicy = resolvePlacementOnUnenforceableTrustedTypes(
          req.optIn.onUnenforceableTrustedTypes,
          options.placementConfig?.onUnenforceableTrustedTypes,
        );
        const serverFallback =
          options.fallbackWhenTrustedTypesUnenforceable ?? effectivePolicy === "server-fallback";
        if (serverFallback) {
          emit("placement-downgrade", "trusted-types-unenforceable", req);
          return server(cleared, "trusted-types-unenforceable");
        }
        // proceed — the route (or host) explicitly accepts the Worker/WASM/SES boundary without TT.
      }

      // Client-eligible: the gate cleared it, the profile permits it, a runtime is present, and the
      // boundary is the required (or stronger) one — place on the client tier (FR-006, acceptance #3).
      return { placement: "client", boundary, reason: "client-eligible", cleared };
    },
  };
}
