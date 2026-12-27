/**
 * @ever-zero/deploy-ever — the deploy family against Ever One's `/v1` (Ever One parity R150/R151/R108).
 *
 * One {@link EverOneHosted} per data repo bundles everything the `0` verbs need for a project linked
 * to Ever One (`ever.yml` `link: { project: <slug>, target: ever }`):
 *   - `ops`         — the CLI's `DeployTargetOps` (deploy · promote · rollback · repointStatus · logs ·
 *                     inspect · domains · alias · list · get), marked `hosted: true` so the CLI skips
 *                     its LOCAL render guards (a hosted deployment id is not a local render);
 *   - `target`      — the rich `DeployTarget` behind `DeployTargetRef` (the kernel `deploy` hook);
 *   - `deployments` — a `DeploymentsProvider` for `0 deployments` / the dashboard;
 *   - `logs`        — a `LogsProvider` (query + polling tail) for `0 logs`;
 *   - `domains`     — a `DomainsProvider` for `0 domains`.
 *
 * Deploys BUILD FROM GIT: `POST /v1/deployments { project, environment, ref? }` — Ever One clones the
 * project's repo at the ref and runs `0 build`, so the ref must be pushed (there is no upload of a
 * local build). The verb waits for the deployment to settle (`ready | error | canceled`) and returns
 * its URL; previews with a ref get their own host (`<project>-<ref>.sites.example`).
 *
 * Promote and rollback are ALIAS RE-POINTS with no rebuild (R76, R150): `promote` always moves
 * PRODUCTION to that deployment's render; a bare `rollback` re-points production at its previous
 * ready deployment, and `rollback <dpl_…>` re-points THAT deployment's own environment (or per-ref
 * preview) at it — never production at a preview build. Ever One has no alias endpoint, so `alias`
 * reports that honestly.
 */

import { readFile } from "node:fs/promises";
import { join } from "node:path";

import {
  EverOneApiError,
  EverOneNotLoggedInError,
  createEverOneClient,
  isNotFound,
  isSignedOut,
  resolveSession,
  TERMINAL_DEPLOYMENT_STATUSES,
  type EverOneClient,
  type EverOneSession,
  type CredentialStore,
  type Deployment as OneDeployment,
  type Domain as OneDomain,
  type FetchLike,
  type LogRecord,
} from "@ever-zero/ever-one";
import type {
  CacheDriverChoice,
  DeployContext,
  DeployResult,
  DeployTarget,
  Domain,
  DomainAddOptions,
  DomainsProvider,
  HostResourceNeeds,
  LogEntry,
  LogLevel,
  LogQuery,
  LogRenderTier,
  LogsProvider,
  LogSource,
  TierMapping,
} from "@ever-zero/core";
import { parse as parseYaml } from "yaml";

import { gitCurrentBranch, resolveDeployRef, type RefSource } from "./ref.js";

/* --------------------------------------------------------------------------------------------------
 * The CLI-facing structural shapes (vendored — a plugin never imports the host, ever-zero-cli).
 * KEEP IN SYNC with apps/cli/src/ops/contracts.ts (`DeployTargetOps`, `ImmutableRender`, …).
 * ------------------------------------------------------------------------------------------------ */

/** The three built-in environments (mirror of the CLI's `Environment`). */
export type OpsEnvironment = "production" | "preview" | "development";

/** Mirror of the CLI's `ImmutableRender`. */
export interface OpsImmutableRender {
  readonly id: string;
  readonly env: OpsEnvironment;
  readonly commit: string;
  readonly output: "ever.output/";
  readonly pinnedBy: { readonly intent: string; readonly dataVersion: string; readonly seed: number };
}

/** Mirror of the CLI's `DeployFlags` (incl. the additive `ref`). */
export interface OpsDeployFlags {
  readonly prod?: boolean;
  readonly prebuilt?: boolean;
  readonly target?: string;
  readonly ref?: string;
}

/** Mirror of the CLI's `RenderTrace`. */
export interface OpsRenderTrace {
  readonly requestId: string;
  readonly route: string;
  readonly tier: "static" | "cached" | "template-fill" | "synthesis";
  readonly cacheHit: boolean;
  readonly provenance: { readonly model: string; readonly version: string; readonly seed: number };
  readonly timestamp: string;
}

/** Mirror of the CLI's `InspectReport`. */
export interface OpsInspectReport {
  readonly render: OpsImmutableRender;
  readonly routes: readonly string[];
  readonly tierMix: Readonly<Record<string, number>>;
  readonly resolvedProviders: Readonly<Record<string, string>>;
  readonly buildLog?: string;
}

/** Mirror of the CLI's 049 `Deployment` (and @ever-zero/plugin's `DeploymentRecord`). */
export interface OpsDeployment {
  readonly id: string;
  readonly env: OpsEnvironment;
  readonly target: string;
  readonly render: OpsImmutableRender;
  readonly status: "queued" | "building" | "ready" | "error" | "canceled" | "unknown";
  readonly provisioning?:
    | { readonly status: "provisioned"; readonly url: string }
    | { readonly status: "pending"; readonly reason: "publish-not-run" | "publish-failed" | "upload-not-run" | "upload-failed" };
  readonly url?: string;
  readonly createdAt: string;
  readonly readyAt?: string;
  readonly source: "cli" | "console";
  readonly aliasedAs?: readonly string[];
}

/** Mirror of the per-environment pointer. */
export interface OpsCurrentPointer {
  readonly env: OpsEnvironment;
  readonly current: OpsDeployment | null;
  readonly latest: OpsDeployment | null;
  readonly rolledBack: boolean;
}

/** What `0 deploy` gets back: the URL plus the hosted deployment's id, ref and status. */
export interface EverOneDeployOutcome {
  readonly url: string;
  readonly deploymentId: string;
  readonly status: OpsDeployment["status"];
  readonly environment: string;
  readonly ref?: string;
  readonly refSource: RefSource;
}

/** The CLI's verb-facing deploy ops (structural mirror of `DeployTargetOps`) + the hosted marker. */
export interface EverOneDeployTargetOps {
  /** Marker: deployment ids are Ever One's (`dpl_…`) — the CLI skips its local render guards. */
  readonly hosted: true;
  deploy(render: OpsImmutableRender, flags: OpsDeployFlags): Promise<EverOneDeployOutcome>;
  promote(deploymentId: string): Promise<void>;
  rollback(deploymentId?: string): Promise<void>;
  repointStatus(): Promise<{ pending: boolean; from?: string; to?: string }>;
  logs(opts: { follow?: boolean; deployment?: string; json?: boolean }): AsyncIterable<OpsRenderTrace>;
  inspect(id: string, opts: { logs?: boolean }): Promise<OpsInspectReport>;
  domains(action: "ls" | "add" | "rm", domain?: string): Promise<readonly string[]>;
  alias(deployment: string, domain: string): Promise<void>;
  list(filter: { env?: OpsEnvironment; project?: string; limit?: number }): Promise<readonly OpsDeployment[]>;
  get(id: string): Promise<OpsDeployment>;
}

/** The read-first deployments provider shape (mirror of @ever-zero/plugin's `DeploymentsProvider`). */
export interface EverOneDeploymentsProvider {
  list(filter: { env?: OpsEnvironment; project?: string; limit?: number }): Promise<readonly OpsDeployment[]>;
  get(id: string): Promise<OpsDeployment>;
  current(env: OpsEnvironment): Promise<OpsCurrentPointer>;
  promote(id: string): Promise<void>;
  rollback(id?: string): Promise<void>;
}

/* --------------------------------------------------------------------------------------------------
 * Errors
 * ------------------------------------------------------------------------------------------------ */

/** The repo is not linked to an Ever One project (no `ever.yml` `link.project`). */
export class NotLinkedToEverOneError extends Error {
  readonly code = "not-linked" as const;
  constructor() {
    super("this data repo is not linked to an Ever One project — run `0 link --project <slug>` first");
    this.name = "NotLinkedToEverOneError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Ever One has no endpoint for this operation. */
export class UnsupportedOnEverOneError extends Error {
  readonly code = "unsupported-on-ever-one" as const;
  constructor(readonly operation: string, detail: string) {
    super(`${operation} is not available on Ever One: ${detail}`);
    this.name = "UnsupportedOnEverOneError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** A deployment ended in `error` / `canceled`, or did not settle in time. */
export class EverOneDeployFailedError extends Error {
  readonly code = "deploy-failed" as const;
  constructor(
    readonly deployment: OneDeployment,
    readonly reason: "error" | "canceled" | "timeout" | "no-url",
    /** On a timeout: the last poll failure, when the final polls failed (a retried network error). */
    readonly lastError?: unknown,
  ) {
    super(
      reason === "timeout"
        ? `deployment ${deployment.id} is still ${deployment.status} — follow it with \`0 inspect ${deployment.id}\`` +
            (lastError !== undefined ? ` (last poll failed: ${lastError instanceof Error ? lastError.message : String(lastError)})` : "")
        : reason === "no-url"
          ? `deployment ${deployment.id} is ready but Ever One reported no URL yet — see \`0 inspect ${deployment.id}\``
          : `deployment ${deployment.id} ended ${deployment.status}` +
            (deployment.provisioning?.status === "pending" ? ` (${deployment.provisioning.reason})` : "") +
            ` — see \`0 inspect ${deployment.id} --logs\``,
    );
    this.name = "EverOneDeployFailedError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/* --------------------------------------------------------------------------------------------------
 * Construction
 * ------------------------------------------------------------------------------------------------ */

/** Options for {@link createEverOneHosted}. */
export interface EverOneHostedOptions {
  /** The data repo (its `ever.yml` names the linked project). */
  readonly cwd: string;
  /** The project slug — overrides `ever.yml` `link.project`. */
  readonly project?: string;
  /** An explicit host (default: `EVER_ONE_HOST`, the last login's host, one-app.ever.co). */
  readonly host?: string;
  /** A ready session (skips host/credential resolution — hosts that already resolved one). */
  readonly session?: Pick<EverOneSession, "host" | "token">;
  /** The credential store / env / fetch (tests inject fakes). */
  readonly store?: CredentialStore;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly fetchImpl?: FetchLike;
  /** Deploy wait: poll interval (default 3 s) and overall timeout (default 15 min). */
  readonly pollIntervalMs?: number;
  readonly waitTimeoutMs?: number;
  /** Injected sleep (tests). */
  readonly sleep?: (ms: number) => Promise<void>;
  /** Injected "current git branch" (tests); default `git symbolic-ref --short HEAD` in `cwd`. */
  readonly currentBranch?: () => Promise<string | undefined>;
}

/** Everything the `0` verbs need for a project hosted on Ever One. */
export interface EverOneHosted {
  readonly project: string;
  readonly host: string;
  readonly client: EverOneClient;
  readonly ops: EverOneDeployTargetOps;
  readonly target: DeployTarget;
  readonly deployments: EverOneDeploymentsProvider;
  readonly logs: LogsProvider;
  readonly domains: DomainsProvider;
}

/** Read `ever.yml` `link: { project, target }` (FACTS — read as data; a missing file reads as none). */
export async function readLink(cwd: string): Promise<{ project?: string; target?: string }> {
  try {
    const doc = parseYaml(await readFile(join(cwd, "ever.yml"), "utf8")) as { link?: unknown } | null;
    const link = doc?.link;
    if (link === null || typeof link !== "object") return {};
    const l = link as Record<string, unknown>;
    return {
      ...(typeof l["project"] === "string" ? { project: l["project"] } : {}),
      ...(typeof l["target"] === "string" ? { target: l["target"] } : {}),
    };
  } catch {
    return {};
  }
}

const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Build the hosted bundle for a data repo: resolve the project (`ever.yml` `link.project`) and the
 * session (`EVER_ONE_TOKEN` for its host, else the stored `0 login`). Throws
 * {@link NotLinkedToEverOneError} / `EverOneNotLoggedInError` when either is missing.
 */
export async function createEverOneHosted(opts: EverOneHostedOptions): Promise<EverOneHosted> {
  const project = opts.project ?? (await readLink(opts.cwd)).project;
  if (project === undefined || project.length === 0) throw new NotLinkedToEverOneError();
  let session: Pick<EverOneSession, "host" | "token"> | null = opts.session ?? null;
  if (session === null) {
    session = await resolveSession({
      ...(opts.host !== undefined ? { host: opts.host } : {}),
      env: opts.env ?? process.env,
      ...(opts.store !== undefined ? { store: opts.store } : {}),
    });
  }
  if (session === null) throw new EverOneNotLoggedInError(opts.host ?? "the Ever One host");
  const client = createEverOneClient({
    baseUrl: session.host,
    token: session.token,
    ...(opts.fetchImpl !== undefined ? { fetchImpl: opts.fetchImpl } : {}),
  });
  return bindHosted(project, session.host, client, opts);
}

/* --------------------------------------------------------------------------------------------------
 * Mapping Ever One → the framework's shapes
 * ------------------------------------------------------------------------------------------------ */

/**
 * An Ever One environment name as the framework's env. Ever One allows custom environments
 * (`[a-z0-9-]`); like the CLI's `--target=<name>` path, a custom name rides as a deploy-time
 * WIDENING of the three built-ins (the value is kept verbatim).
 */
function asEnv(env: string): OpsEnvironment {
  return env as OpsEnvironment;
}

/** Ever One's deployment → the CLI's 049 `Deployment` shape. Addresses + status only (FR-022). */
export function toOpsDeployment(d: OneDeployment): OpsDeployment {
  const url = typeof d.url === "string" && d.url.length > 0 ? d.url : undefined;
  const provisioning =
    d.provisioning?.status === "provisioned"
      ? { status: "provisioned" as const, url: d.provisioning.url }
      : d.provisioning?.status === "pending" &&
          ["publish-not-run", "publish-failed", "upload-not-run", "upload-failed"].includes(d.provisioning.reason)
        ? { status: "pending" as const, reason: d.provisioning.reason as "publish-not-run" | "publish-failed" | "upload-not-run" | "upload-failed" }
        : undefined;
  return {
    id: d.id,
    env: asEnv(d.env),
    target: d.target,
    render: {
      id: d.renderId ?? d.id,
      env: asEnv(d.env),
      commit: d.commit ?? d.gitRef ?? "",
      output: "ever.output/",
      pinnedBy: { intent: "deploy", dataVersion: "", seed: 0 },
    },
    status: d.status,
    ...(provisioning !== undefined ? { provisioning } : {}),
    ...(url !== undefined ? { url } : {}),
    createdAt: d.createdAt,
    ...(typeof d.readyAt === "string" ? { readyAt: d.readyAt } : {}),
    source: d.source === "cli" ? "cli" : "console",
  };
}

const LOG_TIERS: readonly LogRenderTier[] = ["static", "cached", "template-fill", "synthesis"];
const LOG_LEVELS_SET: readonly LogLevel[] = ["debug", "info", "warn", "error"];
const LOG_SOURCES_SET: readonly LogSource[] = ["request", "build", "runtime", "console"];

/** An Ever One log record → the framework's `LogEntry` (`system` folds into `runtime`; unknown tier → static). */
export function toLogEntry(r: LogRecord): LogEntry {
  const seed = Number(r.provenance?.seed ?? 0);
  const attributes: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(r.attributes ?? {})) {
    if (typeof v === "string" || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) attributes[k] = v;
  }
  return {
    requestId: r.requestId ?? "",
    route: r.route ?? "",
    tier: LOG_TIERS.includes(r.tier as LogRenderTier) ? (r.tier as LogRenderTier) : "static",
    cacheHit: r.cacheHit === true,
    provenance: { model: r.provenance?.model ?? "", version: r.provenance?.version ?? "", seed: Number.isFinite(seed) ? seed : 0 },
    timestamp: r.timestamp,
    level: LOG_LEVELS_SET.includes(r.level) ? r.level : "info",
    source: LOG_SOURCES_SET.includes(r.source as LogSource) ? (r.source as LogSource) : "runtime",
    ...(typeof r.deploymentId === "string" ? { deploymentId: r.deploymentId } : {}),
    ...(r.env === "production" || r.env === "preview" || r.env === "development" ? { env: r.env } : {}),
    ...(typeof r.message === "string" ? { message: r.message } : {}),
    ...(Object.keys(attributes).length > 0 ? { attributes } : {}),
  };
}

/** An Ever One domain → the framework's 052 `Domain`. */
export function toDomain(d: OneDomain): Domain {
  const method = d.challenge?.method === "dns-cname" ? "dns-cname" : "dns-txt";
  return {
    id: d.id,
    name: d.name,
    status: (["pending", "verifying", "verified", "failed"].includes(d.status) ? d.status : "pending") as Domain["status"],
    challenge: {
      method,
      recordName: d.challenge?.record_name ?? "",
      recordValue: d.challenge?.record_value ?? "",
    },
    ...(typeof d.verified_at === "string" ? { verifiedAt: d.verified_at } : {}),
    attachedProjectIds: (d.attached ?? []).map((a) => a.project_id),
    createdAt: d.created_at ?? "",
    updatedAt: d.last_checked_at ?? d.verified_at ?? d.created_at ?? "",
  };
}

/** The Ever One-hosted runtime's tier mapping: a long-running `0` server on Ever Zero's nodes. */
export const EVER_ONE_TIERS: TierMapping = Object.freeze({
  tier0: { kind: "node-static-dir" },
  tier1: { kind: "disk" },
  pipeline: "long-running-process",
}) as TierMapping;

/** Least-privilege needs (names only — Principle 9). */
export const EVER_ONE_NEEDS: HostResourceNeeds = Object.freeze({
  network: ["one-app.ever.co"],
  secrets: ["EVER_ONE_TOKEN"],
}) as HostResourceNeeds;

const EVER_ONE_CACHE_DRIVER: CacheDriverChoice = "fs";

/* --------------------------------------------------------------------------------------------------
 * The bundle
 * ------------------------------------------------------------------------------------------------ */

function bindHosted(project: string, host: string, client: EverOneClient, opts: EverOneHostedOptions): EverOneHosted {
  const sleep = opts.sleep ?? defaultSleep;
  const pollMs = opts.pollIntervalMs ?? 3_000;
  const timeoutMs = opts.waitTimeoutMs ?? 15 * 60_000;
  const currentBranch = opts.currentBranch ?? gitCurrentBranch(opts.cwd);
  let provider: string | undefined;

  /** The project's Git host (decides `pr:<n>`), fetched once. */
  async function projectProvider(): Promise<string> {
    if (provider === undefined) {
      try {
        provider = (await client.getProject(project)).provider ?? "github";
      } catch {
        provider = "github";
      }
    }
    return provider;
  }

  /**
   * A poll failure worth retrying — a 5xx/429, or a network/abort/timeout failure from `fetch` — the
   * build keeps going server-side. Anything else (a 4xx, a signed-out key, a bug) stops the wait.
   */
  function transient(err: unknown): boolean {
    if (err instanceof EverOneApiError) return !isSignedOut(err) && (err.status >= 500 || err.status === 429);
    if (!(err instanceof Error)) return false;
    if (err.name === "AbortError" || err.name === "TimeoutError") return true;
    // undici: "fetch failed" (connect), "terminated" (a reset mid-body), plus socket-level wording.
    return err.name === "TypeError" && /fetch failed|network|terminated|socket|ECONNRESET/i.test(err.message);
  }

  /** Poll until the deployment settles, or the timeout passes (a transient poll failure is retried). */
  async function waitFor(d: OneDeployment): Promise<OneDeployment> {
    const deadline = Date.now() + timeoutMs;
    let current = d;
    let lastError: unknown;
    while (!TERMINAL_DEPLOYMENT_STATUSES.includes(current.status)) {
      if (Date.now() >= deadline) throw new EverOneDeployFailedError(current, "timeout", lastError);
      await sleep(pollMs);
      try {
        current = { ...(await client.getDeployment(current.id)), project: current.project ?? project };
        lastError = undefined;
      } catch (err) {
        if (!transient(err)) throw err;
        lastError = err;
      }
    }
    if (current.status !== "ready") throw new EverOneDeployFailedError(current, current.status === "canceled" ? "canceled" : "error");
    return current;
  }

  /** Start + wait: the ONE deploy path both the ops verb and the rich target use. */
  async function deployTo(environment: string, flagRef: string | undefined): Promise<EverOneDeployOutcome> {
    const resolved = await resolveDeployRef({
      flag: flagRef,
      environment,
      env: opts.env ?? process.env,
      provider: flagRef !== undefined && /^pr:/.test(flagRef.trim()) ? await projectProvider() : "github",
      currentBranch,
    });
    const started = await client.createDeployment({
      project,
      environment,
      ...(resolved.ref !== undefined ? { ref: resolved.ref } : {}),
    });
    const done = await waitFor(started);
    const url = done.url ?? (done.provisioning?.status === "provisioned" ? done.provisioning.url : undefined);
    if (url === undefined) throw new EverOneDeployFailedError(done, "no-url");
    return {
      url,
      deploymentId: done.id,
      status: done.status,
      environment,
      ...(resolved.ref !== undefined ? { ref: resolved.ref } : {}),
      refSource: resolved.source,
    };
  }

  /** The environment a CLI deploy targets: `--prod` → production, else the render's (named) env. */
  function envFor(render: OpsImmutableRender, flags: OpsDeployFlags): string {
    if (flags.prod) return "production";
    return flags.target ?? render.env ?? "preview";
  }

  /** A record's identity for de-duplication across polls. */
  const keyOf = (r: LogRecord): string => r.id ?? `${r.timestamp}|${r.requestId}|${r.message ?? ""}`;

  /**
   * Stream log records oldest-first. Only the very FIRST poll of a query with no `since` reads one page
   * (the newest records — never the whole history); every later poll pages through `nextCursor`
   * (newest-first) to the end of its window, so a burst larger than one page is never dropped — even
   * when the first poll came back empty. `since` is the newest emitted time (Ever One's `since` is
   * inclusive — records AT it are filtered by identity, and only those are remembered, so the set never
   * grows without bound). Times compare as instants; a record whose time cannot be read is remembered
   * by identity and never moves `since`. With `until`, every poll is bounded by it, and following stops
   * after a poll that STARTED once `until` had passed (so nothing up to `until` is skipped).
   */
  async function* pollLogs(q: {
    project?: string;
    deployment?: string;
    level?: LogLevel;
    source?: LogSource;
    since?: string;
    until?: string;
    follow?: boolean;
  }): AsyncGenerator<LogRecord> {
    let since = q.since;
    let sinceMs = since !== undefined ? Date.parse(since) : Number.NaN;
    let atSince = new Set<string>();
    /** Records whose timestamp cannot be parsed — remembered by identity (bounded) so none repeats. */
    const unparsed = new Set<string>();
    const MAX_PAGES = 20;
    const untilMs = q.until !== undefined ? Date.parse(q.until) : Number.NaN;
    let firstPoll = true;
    for (;;) {
      const fresh: LogRecord[] = [];
      let cursor: string | undefined;
      const pages = firstPoll && since === undefined ? 1 : MAX_PAGES;
      firstPoll = false;
      const pollStarted = Date.now();
      for (let page = 0; page < pages; page++) {
        const res = await client.queryLogs({
          project: q.project ?? project,
          ...(q.deployment !== undefined ? { deployment: q.deployment } : {}),
          ...(q.level !== undefined ? { level: q.level } : {}),
          ...(q.source !== undefined ? { source: q.source } : {}),
          ...(since !== undefined ? { since } : {}),
          ...(q.until !== undefined ? { until: q.until } : {}),
          ...(cursor !== undefined ? { cursor } : {}),
          limit: 200,
        });
        // Skip what was already emitted, but keep paging: an unseen record AT `since` may sit on a later page.
        for (const item of res.items) if (!atSince.has(keyOf(item)) && !unparsed.has(keyOf(item))) fresh.push(item);
        if (res.nextCursor === null || res.nextCursor === undefined) break;
        cursor = res.nextCursor;
      }
      // Newest-first from the API → emit oldest-first (append order).
      fresh.reverse();
      for (const item of fresh) {
        const t = Date.parse(item.timestamp);
        if (Number.isNaN(t)) {
          if (unparsed.size >= 10_000) unparsed.clear();
          unparsed.add(keyOf(item));
          yield item;
          continue;
        }
        if (Number.isNaN(sinceMs) || t > sinceMs) {
          sinceMs = t;
          since = item.timestamp;
          atSince = new Set<string>();
        }
        if (t === sinceMs) atSince.add(keyOf(item));
        yield item;
      }
      if (!q.follow || pollStarted >= untilMs) return;
      await sleep(Math.max(1_000, Math.min(pollMs, 5_000)));
    }
  }

  const ops: EverOneDeployTargetOps = {
    hosted: true,
    async deploy(render, flags) {
      return deployTo(envFor(render, flags), flags.ref);
    },
    async promote(deploymentId) {
      await client.promoteDeployment(deploymentId);
    },
    async rollback(deploymentId) {
      if (deploymentId === undefined) {
        await client.rollbackDeployment({ project, environment: "production" });
        return;
      }
      // Re-point the deployment's OWN environment (and per-ref preview) — never production at a preview build.
      const d = await client.getDeployment(deploymentId);
      await client.rollbackDeployment({
        project,
        environment: d.env,
        ...(typeof d.ref === "string" && d.ref.length > 0 ? { ref: d.ref } : {}),
        to: deploymentId,
      });
    },
    async repointStatus() {
      const pointers = await client.currentDeployments(project);
      const prod = pointers.find((p) => p.env === "production" && p.ref === undefined);
      if (!prod) return { pending: false };
      return {
        pending: false,
        ...(prod.current ? { to: prod.current.id } : {}),
        ...(prod.rolledBack && prod.latest ? { from: prod.latest.id } : {}),
      };
    },
    async *logs(o) {
      for await (const r of pollLogs({ ...(o.deployment !== undefined ? { deployment: o.deployment } : {}), ...(o.follow ? { follow: true } : {}) })) {
        const e = toLogEntry(r);
        yield { requestId: e.requestId, route: e.route, tier: e.tier, cacheHit: e.cacheHit, provenance: e.provenance, timestamp: e.timestamp };
      }
    },
    async inspect(id, o) {
      const d = await client.getDeployment(id);
      const mapped = toOpsDeployment(d);
      let buildLog: string | undefined;
      if (o.logs) {
        const page = await client.queryLogs({ project, deployment: id, source: "build", limit: 200 });
        const lines = [...page.items].reverse().map((r) => r.message ?? "").filter((m) => m.length > 0);
        // Ever One keeps log LINE TEXT only when its operator enabled it; say so rather than print nothing.
        buildLog =
          lines.length > 0
            ? lines.join("\n")
            : page.items.length > 0
              ? `(${page.items.length} build log records; this Ever One does not retain their text)`
              : "(no build log records)";
      }
      return {
        render: mapped.render,
        // Ever One reports no per-route tier mix for a deployment — honest empties, never invented.
        routes: [],
        tierMix: {},
        resolvedProviders: { deploy: "@ever-zero/deploy-ever", target: d.target, host },
        ...(buildLog !== undefined ? { buildLog } : {}),
      };
    },
    async domains(action, domain) {
      if (action === "add" && domain) await client.addDomain(domain);
      if (action === "rm" && domain) await client.removeDomain(domain);
      return (await client.listDomains()).map((d) => d.name);
    },
    async alias() {
      throw new UnsupportedOnEverOneError(
        "0 alias",
        "Ever One has no alias endpoint — previews get their own host per ref (`0 deploy --ref <branch|pr:N>`), " +
          "and a custom domain attaches to production (`0 domains attach <domain>`).",
      );
    },
    async list(filter) {
      // Ever One pages 50 at a time: follow `nextCursor` until the requested limit (default one page).
      const want = filter.limit !== undefined ? Math.max(filter.limit, 1) : 50;
      const out: OpsDeployment[] = [];
      let cursor: string | undefined;
      while (out.length < want) {
        const page = await client.listDeployments({
          project: filter.project ?? project,
          ...(filter.env !== undefined ? { env: filter.env } : {}),
          limit: Math.min(want - out.length, 50),
          ...(cursor !== undefined ? { cursor } : {}),
        });
        out.push(...page.items.map(toOpsDeployment));
        if (page.nextCursor === null || page.items.length === 0) break;
        cursor = page.nextCursor;
      }
      return out.slice(0, want);
    },
    async get(id) {
      return toOpsDeployment(await client.getDeployment(id));
    },
  };

  const target: DeployTarget = {
    name: "ever",
    tiers: EVER_ONE_TIERS,
    cacheDriver: EVER_ONE_CACHE_DRIVER,
    needs: EVER_ONE_NEEDS,
    async deploy(ctx: DeployContext): Promise<DeployResult> {
      const out = await deployTo(ctx.env, ctx.ref);
      return { url: out.url, provisioning: { status: "provisioned", url: out.url }, target: "ever", tierMapping: EVER_ONE_TIERS };
    },
  };

  const deployments: EverOneDeploymentsProvider = {
    list: (filter) => ops.list(filter),
    get: (id) => ops.get(id),
    async current(env) {
      const pointers = await client.currentDeployments(project);
      const p = pointers.find((x) => x.env === env && x.ref === undefined);
      return {
        env,
        current: p?.current ? toOpsDeployment(p.current) : null,
        latest: p?.latest ? toOpsDeployment(p.latest) : null,
        rolledBack: p?.rolledBack ?? false,
      };
    },
    promote: (id) => ops.promote(id),
    rollback: (id) => ops.rollback(id),
  };

  const logs: LogsProvider = {
    async query(q: LogQuery) {
      const page = await client.queryLogs({
        project: q.project ?? project,
        ...(q.deployment !== undefined ? { deployment: q.deployment } : {}),
        ...(q.level !== undefined ? { level: q.level } : {}),
        ...(q.source !== undefined ? { source: q.source } : {}),
        ...(q.since !== undefined ? { since: q.since } : {}),
        ...(q.until !== undefined ? { until: q.until } : {}),
        ...(q.limit !== undefined ? { limit: Math.min(Math.max(q.limit, 1), 200) } : {}),
      });
      return page.items.map(toLogEntry);
    },
    async *tail(q: LogQuery) {
      for await (const r of pollLogs({
        ...(q.project !== undefined ? { project: q.project } : {}),
        ...(q.deployment !== undefined ? { deployment: q.deployment } : {}),
        ...(q.level !== undefined ? { level: q.level } : {}),
        ...(q.source !== undefined ? { source: q.source } : {}),
        ...(q.since !== undefined ? { since: q.since } : {}),
        ...(q.until !== undefined ? { until: q.until } : {}),
        follow: true,
      })) {
        yield toLogEntry(r);
      }
    },
  };

  const domains: DomainsProvider = {
    async add(name: string, o?: DomainAddOptions) {
      return toDomain(await client.addDomain(name, o?.method));
    },
    async list() {
      return (await client.listDomains()).map(toDomain);
    },
    async verify(name: string) {
      return toDomain(await client.verifyDomain(name));
    },
    async attach(name: string, projectIds: ReadonlyArray<string>) {
      await client.attachDomain(name, projectIds.length > 0 ? projectIds : [project]);
      return toDomain(await client.getDomain(name));
    },
    async detach(name: string, projectIds: ReadonlyArray<string>) {
      await client.detachDomain(name, projectIds.length > 0 ? projectIds : [project]);
      return toDomain(await client.getDomain(name));
    },
    async remove(name: string) {
      try {
        await client.removeDomain(name);
      } catch (err) {
        if (isNotFound(err)) return; // already gone — remove is idempotent
        throw err;
      }
    },
  };

  return { project, host, client, ops, target, deployments, logs, domains };
}
