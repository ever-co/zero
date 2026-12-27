/**
 * Contract: the 0 CLI deployment-lifecycle ops verbs (the Vercel-parity surface).
 *
 * Feature: 034-cli-ops-verbs · Design refs: §38 Table 20, §62 Table 33, §70.1, §70.5.
 * Constitution: Principle 1 (data repo code-free),
 * Principle 3 (immutable render is the pinned artifact), Principle 8 (deploy is a swappable
 * provider), Principle 5 (logs carry provenance).
 *
 * LOAD-BEARING INVARIANT: promote/rollback re-point an alias at an EXISTING immutable render —
 * there is NO rebuild/re-render entry point on that path (§62; FR-002, FR-003, FR-004).
 *
 * `apps/cli` owns the verb shape + the immutable-render contract and DELEGATES host-specific work
 * to the resolved `DeployTarget` provider — it carries no vendor edge (CON-001, Principle 8).
 * This file is authoritative for the data model; it is illustrative TypeScript, not an implementation.
 *
 * AS-BUILT (implemented): this delegation is REAL — `apps/cli/src/ops/deploy-ops.ts` `DeployOps`
 * resolves the per-environment `DeployTargetOps` from the kernel registry via `DeployTargetOpsRef`
 * (`kernel-bridge.ts` `resolveDeployOps`) and every ops command (`commands/{deploy,promote,rollback,
 * logs,inspect,domains,alias,link,pull}.ts`) delegates through it; promote/rollback call ONLY
 * `repointTo`/`promote`/`rollback` (no rebuild entry point), guarded by `artifact.ts`'s
 * `RenderNotFoundError` on a pruned render. The no-vendor edge holds (`test/ops/no-vendor.test.ts`).
 * The credentialed live backend (token mint / byte upload / hosted alias re-point) is the resolved
 * provider's, marked `TODO(infra)` where not yet wired — never silently faked (NFR-010).
 */

/** The three environments (§62). Custom envs via `--target` are a [NEEDS CLARIFICATION]. */
export type Environment = 'production' | 'preview' | 'development';

/** The immutable rendered artifact `0 build` emits — the Build-Output-API analog (§62). */
export interface ImmutableRender {
  readonly id: string; // deployment id / URL
  readonly env: Environment;
  readonly commit: string; // source commit (§70.1 inspect)
  /** Always `ever.output/`; NEVER committed to the data repo (§62, Principle 1). */
  readonly output: 'ever.output/';
  /** Reproducible by construction — the render is pinned (Principle 3). */
  readonly pinnedBy: { readonly intent: string; readonly dataVersion: string; readonly seed: number };
}

/** Provenance-rich render/runtime trace (§15.2) — strictly richer than `vercel logs` (Principle 5). */
export interface RenderTrace {
  readonly requestId: string;
  readonly route: string;
  readonly tier: 'static' | 'cached' | 'template-fill' | 'synthesis';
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
  readonly target?: string; // --target=<env> → a custom environment [NEEDS CLARIFICATION]
  readonly ref?: string; // --ref <branch|pr:N|refs/…|sha> → the git ref to deploy (additive; Ever One spec 012)
}

/**
 * The `DeployTarget`-facing operations the ops verbs delegate to. Resolved one-per-environment by
 * the kernel (§37, §48). `apps/cli` depends on THIS interface, never a concrete target (Principle 8).
 */
export interface DeployTargetOps {
  /** `0 deploy [--prod] [--prebuilt] [--target]` — ship a render via the configured target (§37). */
  deploy(render: ImmutableRender, flags: DeployFlags): Promise<{ url: string }>;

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
  domains(action: 'ls' | 'add' | 'rm', domain?: string): Promise<readonly string[]>;

  /** `0 alias <deployment> <domain>` — attach/move a custom or preview URL (FR-011, §62). */
  alias(deployment: string, domain: string): Promise<void>;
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
  /** `0 env pull` — write a local env file (distinct from `0 pull` which pulls settings+env). */
  pull(env: Environment, file?: string): Promise<{ file: string }>;
  /** `0 env run -- <cmd>` — inject vars without writing to disk. */
  run(env: Environment, command: string[]): Promise<{ exitCode: number }>;
}

/** Project binding. `0 link` and `0 pull` are DISTINCT commands (§62 Table 33). */
export interface ProjectBindingOps {
  /** `0 link` — bind the local data repo to a hosted project (§70.5). */
  link(): Promise<void>;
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
