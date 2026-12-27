/**
 * @ever-zero/ever-one — the Ever One `/v1` wire shapes the framework reads, VERBATIM (field names and
 * casing exactly as Ever One serializes them — deployments and logs are camelCase, projects,
 * secrets and domains snake_case). Mirrors `ever-co/one` @ develop (`crates/plugins/{ever-auth,
 * projects,deployments,secrets,logs,domains,cli}`); a field Ever One may omit is optional here.
 */

/** `GET /v1/ever-auth/whoami` — who the key belongs to and what it may do. */
export interface WhoAmI {
  readonly user: { readonly id: string; readonly handle?: string; readonly displayName?: string };
  readonly authed?: {
    readonly userId: string;
    readonly organizationId: string;
    readonly role: string;
    readonly githubLogin?: string | null;
  };
  readonly workspace: { readonly id: string; readonly slug: string; readonly name: string; readonly personal: boolean };
  readonly role: string;
  readonly permissions: readonly string[];
  readonly project: WhoAmIProject | null;
  readonly credential: {
    readonly kind: string;
    readonly id: string;
    readonly job_kind?: string | null;
    readonly scopes?: readonly string[] | null;
    readonly expires_at?: string | null;
  };
  readonly github?: { readonly connected: boolean; readonly login?: string | null };
}

/** The `project` block of whoami when `?project=<slug>` is passed. */
export interface WhoAmIProject {
  readonly id: string;
  readonly slug: string;
  readonly provider: string;
  readonly owner: string;
  readonly repo: string;
  readonly branch: string;
}

/** A project (`GET /v1/projects`, snake_case). Lookups are by `slug` only. */
export interface Project {
  readonly id: string;
  readonly workspace_id?: string;
  readonly slug: string;
  readonly name: string;
  readonly provider?: string;
  readonly owner?: string;
  readonly repo?: string;
  readonly branch?: string;
  readonly status?: "provisioning" | "active" | "dangling" | "archived" | (string & {});
  readonly visibility?: string;
  readonly deploy_target?: string | null;
  readonly renderer?: string | null;
  readonly created_at?: string;
  readonly updated_at?: string;
}

/** `GET /api/projects/settings` — the project's by-name env references (and values with `resolve=1`). */
export interface ProjectSettings {
  readonly link?: { readonly project?: string; readonly target?: string };
  readonly env?: Readonly<Record<string, string>>;
  readonly environments?: Readonly<Record<string, { readonly env?: Readonly<Record<string, string>> }>>;
}

/** A deployment's lifecycle (sticky once terminal). */
export type DeploymentStatus = "queued" | "building" | "ready" | "error" | "canceled" | "unknown";

/** The deploy statuses after which a deployment never changes again. */
export const TERMINAL_DEPLOYMENT_STATUSES: readonly DeploymentStatus[] = ["ready", "error", "canceled"];

/** Whether the host URL is known yet (the same shape as the framework's `DeployProvisioning`). */
export type Provisioning =
  | { readonly status: "provisioned"; readonly url: string }
  | {
      readonly status: "pending";
      readonly reason: "publish-not-run" | "publish-failed" | "upload-not-run" | "upload-failed" | (string & {});
    };

/** A deployment (`/v1/deployments*`, camelCase). `project` (the slug) is set only on list + create. */
export interface Deployment {
  readonly id: string;
  readonly projectId: string;
  readonly project?: string;
  readonly env: string;
  readonly target: string;
  /** The git ref asked for (`refs/pull/42/merge`, `feature/x`, …), when one was. */
  readonly gitRef?: string | null;
  /** The per-ref preview key (`pr:42`, `branch:feature/x`, …) — only for per-ref previews. */
  readonly ref?: string | null;
  readonly commit?: string | null;
  readonly renderId?: string | null;
  readonly status: DeploymentStatus;
  readonly url?: string | null;
  readonly provisioning?: Provisioning;
  readonly source?: string;
  readonly createdAt: string;
  readonly readyAt?: string | null;
}

/** `POST /v1/deployments` body (Ever One refuses unknown fields). */
export interface CreateDeploymentInput {
  /** The project slug. */
  readonly project: string;
  /** The environment — ALWAYS sent (Ever One defaults a missing one to production). */
  readonly environment: string;
  /** A git ref to build (a branch, `refs/heads/…`, `refs/tags/…`, `refs/pull/N/merge`, a sha). */
  readonly ref?: string;
  /** The deploy target id (`ever`, …); omitted = the project's default. */
  readonly target?: string;
}

/** One page of `GET /v1/deployments`. */
export interface DeploymentPage {
  readonly items: readonly Deployment[];
  readonly nextCursor: string | null;
}

/** One environment's (or per-ref preview's) pointer from `GET /v1/deployments/current`. */
export interface CurrentDeployment {
  readonly env: string;
  readonly ref?: string;
  readonly current: Deployment | null;
  readonly latest: Deployment | null;
  readonly rolledBack: boolean;
}

/** `POST /v1/deployments/rollback` body. */
export interface RollbackInput {
  readonly project: string;
  readonly environment?: string;
  /** A per-ref preview to roll back (a stored key such as `branch:feature/a`, or a git ref). */
  readonly ref?: string;
  /** The deployment id to re-point at; omitted = the previous ready one. */
  readonly to?: string;
}

/** One secret's metadata — NEVER a value (`GET /v1/secrets`, snake_case). */
export interface SecretMeta {
  readonly name: string;
  readonly environment: string;
  readonly readable: boolean;
  readonly updated_at?: string;
}

/** `GET /v1/secrets` — the selected backend and the secret names in scope. */
export interface SecretList {
  readonly backend: string;
  readonly source: string;
  readonly readable: boolean;
  readonly git_backend?: string | null;
  readonly divergent?: boolean;
  readonly secrets: readonly SecretMeta[];
}

/** A log record (`GET /v1/logs`, camelCase) — Zero 050's `LogEntry` plus `id`/`project`. */
export interface LogRecord {
  readonly id?: string;
  readonly requestId: string;
  readonly route: string;
  readonly tier: string;
  readonly cacheHit: boolean;
  readonly provenance: {
    readonly model?: string;
    readonly version?: string;
    readonly seed?: number | string;
    readonly dataVersion?: string;
  };
  readonly timestamp: string;
  readonly level: "debug" | "info" | "warn" | "error";
  readonly source: "request" | "build" | "runtime" | "console" | "system";
  readonly deploymentId?: string;
  readonly env?: string;
  readonly message?: string;
  readonly attributes?: Readonly<Record<string, unknown>>;
  readonly degradation?: ReadonlyArray<{ readonly kind: string; readonly detail?: string }>;
  readonly project?: string;
}

/** `GET /v1/logs` query (level is a MINIMUM; limit is clamped to 1–200 by Ever One). */
export interface LogsQuery {
  readonly project?: string;
  readonly deployment?: string;
  readonly level?: "debug" | "info" | "warn" | "error";
  readonly source?: "request" | "build" | "runtime" | "console" | "system";
  readonly since?: string;
  readonly until?: string;
  readonly limit?: number;
  readonly cursor?: string;
}

/** One page of `GET /v1/logs`. */
export interface LogPage {
  readonly items: readonly LogRecord[];
  readonly nextCursor: string | null;
}

/** A custom domain (`/v1/domains*`, snake_case). */
export interface Domain {
  readonly id: string;
  readonly name: string;
  readonly status: "pending" | "verifying" | "verified" | "failed" | (string & {});
  readonly challenge?: { readonly method: string; readonly record_name: string; readonly record_value: string };
  readonly verified_at?: string | null;
  readonly last_checked_at?: string | null;
  readonly created_at?: string;
  readonly attached?: ReadonlyArray<{ readonly project_id: string; readonly committed: boolean }>;
}

/** The result of attaching/detaching a domain (what each project's ever.yml mirror did). */
export interface DomainMirrorResult {
  readonly mirrored: ReadonlyArray<{
    readonly project: string;
    readonly git: { readonly status: "committed"; readonly sha: string } | { readonly status: "unchanged" } | {
      readonly status: "deferred";
      readonly reason: string;
    };
  }>;
}
