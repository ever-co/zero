/**
 * ops/contracts — the authoritative ops-verb contracts, vendored into the package (T001, CON-001).
 *
 * Copied verbatim from docs/specs/034-cli-ops-verbs/contracts/ops-verbs.ts so source can import the
 * load-bearing types without reaching into `docs/specs/`. This file is the AUTHORITATIVE shared contract
 * for the deployment-lifecycle ops verbs — sibling packages (the resolved DeployTarget providers)
 * line up against THESE shapes.
 *
 * LOAD-BEARING INVARIANT: promote/rollback re-point an alias at an EXISTING immutable render — there
 * is NO rebuild/re-render entry point on that path (§62; FR-002, FR-003, FR-004).
 *
 * `apps/cli` owns the verb shape + the immutable-render contract and DELEGATES host-specific work to
 * the resolved `DeployTarget` provider — it carries no vendor edge (CON-001, Principle 8).
 */

/**
 * The three built-in environments (§62). RESOLVED: custom NAMED
 * environments are supported additively via `0 deploy --target=<name>`, resolved from ever.yml
 * `environments:` — see `DeployEnvironment` (ops/environments.ts), which WIDENS this closed union for
 * the deploy path without changing it here (the contract's three-environment shape is unchanged).
 */
export type Environment = "production" | "preview" | "development";

/** The immutable rendered artifact `0 build` emits — the Build-Output-API analog (§62). */
export interface ImmutableRender {
  readonly id: string; // deployment id / URL
  readonly env: Environment;
  readonly commit: string; // source commit (§70.1 inspect)
  /** Always `ever.output/`; NEVER committed to the data repo (§62, Principle 1). */
  readonly output: "ever.output/";
  /** Reproducible by construction — the render is pinned (Principle 3). */
  readonly pinnedBy: { readonly intent: string; readonly dataVersion: string; readonly seed: number };
}

/** Provenance-rich render/runtime trace (§15.2) — strictly richer than `vercel logs` (Principle 5). */
export interface RenderTrace {
  readonly requestId: string;
  readonly route: string;
  readonly tier: "static" | "cached" | "template-fill" | "synthesis";
  readonly cacheHit: boolean;
  readonly provenance: { readonly model: string; readonly version: string; readonly seed: number };
  readonly timestamp: string;
}

/** `0 inspect <id>` report: routes, tier mix, providers resolved, source commit (§70.1). */
export interface InspectReport {
  readonly render: ImmutableRender;
  readonly routes: readonly string[];
  readonly tierMix: Readonly<Record<string, number>>;
  readonly resolvedProviders: Readonly<Record<string, string>>;
  readonly buildLog?: string; // shown with --logs
}

/** `0 deploy` flags (§38 Table 20, §62 Table 33). */
export interface DeployFlags {
  readonly prod?: boolean; // --prod → production
  readonly prebuilt?: boolean; // deploy an existing render WITHOUT re-rendering (FR-005)
  readonly target?: string; // --target=<name> → a NAMED env (built-in or an ever.yml `environments:` one); RESOLVED
  readonly ref?: string; // --ref <branch|pr:N|refs/…|sha> → the git ref to deploy (Ever One R151, spec 012); additive
}

/**
 * The `DeployTarget`-facing operations the ops verbs delegate to. Resolved one-per-environment by
 * the kernel (§37, §48). `apps/cli` depends on THIS interface, never a concrete target (Principle 8).
 */
export interface DeployTargetOps {
  /** `0 deploy [--prod] [--prebuilt] [--target]` — ship a render via the configured target (§37). */
  deploy(render: ImmutableRender, flags: DeployFlags): Promise<{ url: string }>;
  /** Local targets can serve a verified, staged server without another bake (034 FR-005). */
  deployBundle?(render: ImmutableRender, entry: string): Promise<{ url: string }>;

  /**
   * `0 promote <id>` — re-point the production alias at an EXISTING render. NO rebuild, NO re-render.
   * Re-enables production-domain auto-assignment (FR-002, §62). Undo a rollback = promote.
   */
  promote(renderId: string): Promise<void>;

  /**
   * `0 rollback [id]` — instant revert: re-point production at a prior render. NO rebuild (FR-003).
   * Bare (no id) reverts to the previous production render.
   */
  rollback(renderId?: string): Promise<void>;

  /** `0 promote status` / `0 rollback status` — report the pending re-point operation (§62). */
  repointStatus(): Promise<{ pending: boolean; from?: string; to?: string }>;

  /** `0 logs [--follow]` — provenance-rich request + render traces (§15.2, NFR-003). */
  logs(opts: { follow?: boolean; deployment?: string; json?: boolean }): AsyncIterable<RenderTrace>;

  /** `0 inspect <id> [--logs]` — one deployment's metadata (§70.1). */
  inspect(id: string, opts: { logs?: boolean }): Promise<InspectReport>;

  /** `0 domains <ls|add|rm>` — custom-domain management (FR-011, §62). */
  domains(action: "ls" | "add" | "rm", domain?: string): Promise<readonly string[]>;

  /** `0 alias <deployment> <domain>` — attach/move a custom or preview URL (FR-011, §62). */
  alias(deployment: string, domain: string): Promise<void>;

  // ── NEW (049-deployments, ADDITIVE + OPTIONAL — the eight members above are unchanged, so every
  //    existing implementation and the FakeDeployTarget test injection stay assignable, 049 FR-012) ──

  /**
   * `0 deployments` / `0 list` — enumerate deployment EVENTS newest-first, optionally filtered
   * (closes the 034 open question "0 redeploy/0 list parity"; 049 FR-011). OPTIONAL: a target
   * without it ⇒ the verb reports "deployment listing not supported by the configured target"
   * (049 FR-013), never a crash.
   */
  list?(filter: DeploymentListFilter): Promise<readonly Deployment[]>;

  /**
   * Fetch one deployment EVENT record (the union: render + url + status) by DEPLOYMENT id —
   * distinct from `inspect()`, which reports the render METADATA. MUST reject typed-not-found for
   * an unknown/pruned id (049 NFR-006). OPTIONAL (049 FR-012).
   */
  get?(id: string): Promise<Deployment>;

  /**
   * ADDITIVE marker (Ever One parity R150): `true` for a HOSTED target whose ids are the platform's
   * own deployment ids (e.g. Ever One `dpl_…`), not local `ever.output/` renders — the CLI then
   * skips its LOCAL render guards on promote/rollback (the platform validates the id). Absent ⇒ local.
   */
  readonly hosted?: boolean;
}

// ─────────────────────────────────────────────────────────────────────────────
// 049-deployments — the canonical persisted Deployment entity + the read/persistence seams.
// Vendored (widened ADDITIVELY) from docs/specs/049-deployments/contracts/{deployment,
// deployments-provider}.ts; the 034 shapes above are byte-for-byte unchanged (NFR-009).
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The provisioning state of a deploy's host URL (mirror of @ever-zero/core deploy-target.ts) — the
 * URL-KNOWLEDGE axis, kept verbatim. NOT the build lifecycle (see {@link DeploymentStatus}); the two
 * axes MUST NOT be conflated (049 FR-008).
 */
export type DeployProvisioning =
  | { readonly status: "provisioned"; readonly url: string }
  | { readonly status: "pending"; readonly reason: NotProvisionedReason };

/** Why a deploy's host URL is not yet known (mirror of @ever-zero/core deploy-target.ts). */
export type NotProvisionedReason =
  | "publish-not-run"
  | "publish-failed"
  | "upload-not-run"
  | "upload-failed";

/**
 * The NEW build/ship lifecycle of a deployment (049 FR-008) — ORTHOGONAL to
 * {@link DeployProvisioning}. A fire-and-forget target reports `queued`→(`ready`|`error`) and NEVER
 * fabricates `building` (049 FR-019, the honesty rule NFR-006); `unknown` records a lifecycle the
 * store genuinely cannot determine.
 */
export type DeploymentStatus = "queued" | "building" | "ready" | "error" | "canceled" | "unknown";

/** The terminal lifecycle states — once reached, `status` is STICKY (049 FR-020). */
export const TERMINAL_DEPLOYMENT_STATUSES = ["ready", "error", "canceled"] as const;
export type TerminalDeploymentStatus = (typeof TERMINAL_DEPLOYMENT_STATUSES)[number];

/** Which surface initiated the deploy (mirror of `DeployContext.source`). */
export type DeploymentSource = "cli" | "console";

/**
 * The canonical, persisted deployment record (049 FR-001) — the additive UNION of the existing
 * fragments (`ImmutableRender` via `render`; `DeployResult` via `target`/`url?`/`provisioning?`)
 * plus the NEW lifecycle (`status`/`createdAt`/`readyAt?`/`source`/`aliasedAs?`). A deploy EVENT,
 * distinct from the render artifact it ships: `id` is its OWN opaque id, `id !== render.id` in
 * general (049 FR-002 — 1 render : N deployments). Stores ADDRESSES + STATUS only, never rendered
 * content (`render.output` stays the literal `ever.output/` — Principle 1, 049 FR-022). HONESTY
 * (NFR-006): `url` is present ONLY when actually known; `provisioning.status !== 'provisioned'`
 * ⇒ `url` absent; `readyAt` present ⇒ the deployment reached `ready` at least once.
 */
export interface Deployment {
  readonly id: string;
  readonly env: Environment;
  /** The resolved deploy-target name (mirror of `DeployResult.target`), e.g. the default "node". */
  readonly target: string;
  /** The immutable render artifact this deployment shipped. */
  readonly render: ImmutableRender;
  /** The NEW build lifecycle (sticky once terminal — 049 FR-020). */
  readonly status: DeploymentStatus;
  /** The EXISTING url-knowledge state (kept, never overloaded — 049 FR-008/FR-021). */
  readonly provisioning?: DeployProvisioning;
  /** The stable, crawlable host URL — present ONLY when actually KNOWN (049 NFR-006). */
  readonly url?: string;
  /** When the deployment was recorded (ISO-8601). */
  readonly createdAt: string;
  /** When the deployment reached `ready` (ISO-8601), if it did. */
  readonly readyAt?: string;
  /** Which surface initiated it — `0 deploy` (cli) vs the console `/deploy` action. */
  readonly source: DeploymentSource;
  /** Current custom/preview domains pointing at this deployment. */
  readonly aliasedAs?: readonly string[];
}

/**
 * The per-environment "current deployment" pointer (049 FR-010/FR-018). Shipped default (routed to
 * Governance): `current` is the ALIAS target (what is actually serving), `latest` the newest-ready;
 * `rolledBack` is true when they differ (production serves an older deployment).
 */
export interface CurrentDeploymentPointer {
  readonly env: Environment;
  readonly current: Deployment | null;
  readonly latest: Deployment | null;
  readonly rolledBack: boolean;
}

/** The filter a deployments list query accepts (all optional; an unfiltered list is valid). */
export interface DeploymentListFilter {
  readonly env?: Environment;
  readonly project?: string;
  readonly limit?: number;
}

/** A partial lifecycle update applied to a recorded deployment (049 — the store's `update`). */
export interface DeploymentUpdate {
  readonly status?: DeploymentStatus;
  readonly url?: string;
  readonly readyAt?: string;
  readonly aliasedAs?: readonly string[];
  /** The url-knowledge state, kept distinct from `status` (049 FR-008). */
  readonly provisioning?: DeployProvisioning;
}

/**
 * The durable store of `Deployment` rows (049 FR-006) — the swappable persistence seam realizing the
 * `TODO(M5)` render-store (artifact.ts). Shipped default: a dependency-free LOCAL store over the
 * `ever.output/deployments.json` index (the additive sibling of `manifest.json`); a hosted
 * provider-owned store replaces it behind this SAME interface without changing callers.
 * `update` MUST honor sticky-terminal (049 FR-020); `get` rejects typed-not-found; `list` is
 * newest-first and returns `[]` when empty (049 FR-004).
 */
export interface DeployStore {
  record(deployment: Deployment): Promise<Deployment>;
  update(id: string, update: DeploymentUpdate): Promise<Deployment>;
  list(filter: DeploymentListFilter): Promise<readonly Deployment[]>;
  get(id: string): Promise<Deployment>;
}

/**
 * The READ-FIRST deployments provider (049 FR-003) resolved via `DeploymentsProviderRef =
 * defineToken('ever.deployments')` (@ever-zero/plugin tokens.ts). `list`/`get` REQUIRED; `current`/
 * `promote`/`rollback` OPTIONAL — a read-only history provider is a valid, complete provider.
 * `promote`/`rollback` re-point an alias at an EXISTING deployment's render — NO rebuild (049
 * FR-009, §62). Resolved once at boot (NFR-010).
 */
export interface DeploymentsProvider {
  list(filter: DeploymentListFilter): Promise<readonly Deployment[]>;
  get(id: string): Promise<Deployment>;
  current?(env: Environment): Promise<CurrentDeploymentPointer>;
  promote?(id: string): Promise<void>;
  rollback?(id?: string): Promise<void>;
}

/**
 * The creds-free DEFAULT `DeploymentsProvider` marker (049 FR-024): a first-party plugin binds a
 * provider over the LOCAL {@link DeployStore} (`ever.output/deployments.json`) — list/get over the
 * locally-recorded rows, ZERO cloud credentials, honest `[]` when empty — swappable for a hosted
 * provider behind the same `DeploymentsProviderRef` (Principle 8).
 */
export interface DefaultLocalDeploymentsProvider extends DeploymentsProvider {
  /** Marker: backed by the local {@link DeployStore} only (no cloud credentials). */
  readonly backedBy: "local-deploy-store";
}

/** Flags for the `0 deployments` (alias `0 list`) verb (049 FR-011/FR-023). */
export interface DeploymentsVerbFlags {
  readonly env?: Environment;
  readonly project?: string;
  readonly limit?: number;
  /** `--json` → machine-readable rows (one-shot, scriptable, no prompt). */
  readonly json?: boolean;
}

// --- 052-domains: the ADDITIVE, status-bearing domains ops widening (vendored from ------------
// docs/specs/052-domains/contracts/domains-provider.ts `DomainsOpsExtension`) ------------------

/** The `Domain` entity the widened verbs return (owned by @ever-zero/core, 052-domains). */
import type { Domain, DomainAddOptions } from "@ever-zero/core";
export type { Domain, DomainAddOptions };

/**
 * The full user-facing domains action union (052 FR-009): the first three back the legacy
 * `0 domains <ls|add|rm>` shape; `verify`/`attach`/`detach` are the additive verbs. Each routes 1:1
 * to the matching `DomainsProvider` method (`list`/`add`/`remove`/`verify`/`attach`/`detach`).
 */
export type DomainsAction = "ls" | "add" | "rm" | "verify" | "attach" | "detach";

/**
 * The ADDITIVE widening of {@link DeployTargetOps.domains} (052-domains, FR-009, NFR-004 —
 * improve-never-remove): the existing `domains(action) → readonly string[]` signature stays
 * callable and UNCHANGED above; this extension offers the richer, status-bearing `Domain[]` return
 * so the verbs can show verification status. It is a thin facade over the resolved
 * `DomainsProvider` (token `ever.domains`) — never a second source of truth. The optional
 * `projectIds` third parameter (an additive adaptation of the vendored two-arg shape) carries the
 * attach/detach fan-out targets (FR-011); the optional `opts` fourth parameter carries the `add`
 * verification-method selection (FR-002 — `--method dns-txt|dns-cname`) through to `provider.add`,
 * ignored by every other action.
 */
export interface DomainsOpsExtension {
  domains(
    action: DomainsAction,
    domain?: string,
    projectIds?: readonly string[],
    opts?: DomainAddOptions,
  ): Promise<ReadonlyArray<Domain>>;
}

// --- 051-secrets-providers: the `0 secret` management ops surface (vendored ADDITIVELY from ---
// docs/specs/051-secrets-providers/contracts/secrets-provider.ts `SecretsOps`) ------------------

/** The 051 secret scope/meta/resolution shapes are the kernel's canonical ones (vendored there). */
import type { SecretMeta, SecretResolution, SecretScope } from "@ever-zero/kernel";
export type { SecretMeta, SecretResolution, SecretScope };

/**
 * The ops surface the `0 secret` verb delegates to (051 FR-007) — the MANAGEMENT face of the
 * resolved `SecretsProviderRef` backend, additive to {@link EnvOps} (`0 env` manages by-name
 * REFERENCES in ever.yml; `0 secret` manages VALUES in the selected backend). A verb whose backend
 * does not implement the capability (e.g. `get` on a write-only backend) MUST fail with a clear,
 * typed message naming the limitation — never a fake value (FR-003, NFR-001).
 */
export interface SecretsOps {
  /** List secret NAMES + metadata in a scope (names/metadata only — never values). (FR-004.) */
  ls(scope?: SecretScope): Promise<readonly SecretMeta[]>;
  /** Set a secret value by name in the selected backend. Requires a `set`-capable backend. */
  set(name: string, value: string, scope?: SecretScope): Promise<void>;
  /** Delete a secret by name. Requires a `delete`-capable backend. */
  rm(name: string, scope?: SecretScope): Promise<void>;
  /**
   * Read a secret value by name. On a write-only backend this surfaces the `write-only`
   * resolution, never a fabricated value (FR-003, NFR-001).
   */
  get(name: string, scope?: SecretScope): Promise<SecretResolution>;
}

/**
 * Env-var + per-environment Agent/model scoping (§62). Env vars AND the resolved model scope per
 * environment (cheap local model in preview, hosted in prod — FR-006, FR-007). Secrets BY NAME,
 * resolved via a secrets provider (§33, Principle 9). Selection is declarative `ever.yml` data.
 */
export interface EnvOps {
  ls(env: Environment, branch?: string): Promise<Readonly<Record<string, string>>>;
  add(env: Environment, name: string, opts?: { branch?: string }): Promise<void>;
  update(env: Environment, name: string, opts?: { branch?: string }): Promise<void>;
  rm(env: Environment, name: string): Promise<void>;
  /**
   * `0 env pull` — write a local env file. RESOLVED: the `0 pull` / `0 env pull`
   * split is COLLAPSED under `0 pull` — `0 pull --resolve` performs THIS SAME resolution (the unified
   * capability), and `0 env pull` is KEPT as a thin alias delegating to this same method. By default
   * writes the by-NAME references (reference-only, Principle 9). The optional `resolve` opt-in ALSO
   * resolves references to VALUES through the secrets provider into a runtime-only gitignored file for
   * local dev (an unresolved ref keeps its raw `@ref`).
   */
  pull(env: Environment, file?: string, opts?: { resolve?: boolean }): Promise<{ file: string }>;
  /** `0 env run -- <cmd>` — inject vars without writing to disk. */
  run(env: Environment, command: string[]): Promise<{ exitCode: number }>;
}

/**
 * Project binding. `0 link` (binds the project) and `0 pull` (pulls settings+env) remain DISTINCT
 * verbs (§62 Table 33). RESOLVED: the `0 pull` / `0 env pull` split is COLLAPSED —
 * `0 pull --resolve` ALSO writes the runtime env file (the unified `0 env pull` capability), with
 * `0 env pull` kept as a thin alias to the same env-resolution. Both verbs still exist.
 */
export interface ProjectBindingOps {
  /**
   * `0 link` — bind the local data repo to a hosted project (§70.5). Accepts an OPTIONAL binding
   * (`project`/`target`) to write into the reviewable `ever.yml` `link:` block; an absent field keeps
   * the prior value (a partial re-link is idempotent). Returns the binding that was written so the
   * command layer can report `changed` (additive — calling `link()` with no argument still binds the
   * prior/empty value, and the live hosted auto-resolve from the login token stays env-gated).
   */
  link(binding?: { project?: string; target?: string }): Promise<{ project?: string; target?: string } | void>;
  /** `0 pull` — pull project settings + env into config (distinct from `0 env pull`). */
  pull(env?: Environment): Promise<void>;
}

/**
 * A one-shot ops verb is deterministic + scriptable: exit code, machine-readable output, no prompt on
 * the one-shot path (§70.3, FR-013, NFR-002, Principle 3).
 */
export interface OpsVerbResult {
  readonly exitCode: number;
  /** Machine-readable payload (`--json` where Vercel offers it). */
  readonly json?: unknown;
}
