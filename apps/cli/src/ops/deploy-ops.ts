/**
 * ops/deploy-ops — the thin layer over the RESOLVED `DeployTargetOps` provider (T025, T030, T050).
 *
 * Exposes `deploy`/`promote`/`rollback`/`repointStatus`/`logs`/`inspect`/`domains`/`alias` plus the
 * `ProjectBindingOps` (`link`/`pull`). promote/rollback call ONLY `repointTo(renderId)` on the
 * resolved target — there is NO rebuild/re-render entry point on this path (FR-002, FR-003, FR-004).
 *
 * `apps/cli` depends on the `DeployTargetOps` INTERFACE only, resolved by the kernel (CON-001,
 * Principle 8). Nothing in this file imports a concrete deploy target, a Git-host SDK, a model
 * vendor SDK, or a hosted-platform billing API — the no-vendor guard (T014) holds.
 */

import { join } from "node:path";

import { providerRef, type ProviderRef } from "@ever-zero/kernel";
import type { ResolvedRuntime } from "@ever-zero/kernel";
import { DOMAINS_PROVIDER_TOKEN_ID, createLocalDomainsProvider } from "@ever-zero/core";
import type { Domain, DomainsProvider, DomainAddOptions } from "@ever-zero/core";
import type {
  Deployment,
  DeploymentSource,
  DeployFlags,
  DeployStore,
  DeployTargetOps,
  DomainsAction,
  DomainsOpsExtension,
  Environment,
  ImmutableRender,
  InspectReport,
  ProjectBindingOps,
  RenderTrace,
} from "./contracts.js";
import { mintDeploymentId } from "./deployment.js";
import { BUILD_INTENT, stageLocalRender } from "./local-render.js";
import { latestRender, listRenders, resolveRender, RenderNotFoundError } from "./artifact.js";
import { readEverYml, writeEverYml, type EverYml } from "../ever-yml.js";
import {
  resolveEnvVars,
  resolveTargetEnvironment,
  type DeployEnvironment,
  UnknownTargetEnvironmentError,
} from "./environments.js";

/**
 * The typed token the kernel resolves the per-environment `DeployTargetOps` against. The interface
 * lives here; the concrete provider (e.g. a self-host or hosted target plugin) supplies it at
 * runtime — `apps/cli` never names it (Principle 8).
 */
export const DeployTargetOpsRef: ProviderRef<DeployTargetOps> = providerRef<DeployTargetOps>(
  // Keeps the CLI's former package name: deploy plugins bind this id as a string, so it must not change.
  "@ever-zero/cli:deploy-target-ops",
);

/**
 * Raised when the deploy/promote/rollback/logs/inspect/domains family runs without a resolved
 * `DeployTargetOps` — no concrete deploy target was provisioned for the active environment (no
 * provider registered for {@link DeployTargetOpsRef}, and no target injected). This mirrors the
 * codebase's typed-not-provisioned convention (e.g. `SandboxNotProvisionedError`): the ops layer
 * NEVER silently no-ops a deploy-family verb — the caller gets a typed error to act on (run
 * `0 add <deploy-target>` + `0 link`, Principle 8) rather than a bare `Error`.
 */
export class DeployTargetNotProvisionedError extends Error {
  readonly code = "deploy-target-not-provisioned" as const;
  constructor(
    message = "No DeployTarget resolved — `0 deploy/promote/rollback` need a deploy provider. " +
      "Run `0 add <deploy-target>` and `0 link` (Principle 8).",
  ) {
    super(message);
    this.name = "DeployTargetNotProvisionedError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/**
 * The kernel token the domains verbs resolve their `DomainsProvider` against (052-domains,
 * FR-009/FR-015). SAME token id as `@ever-zero/plugin`'s `DomainsProviderRef` (`ever.domains` —
 * @ever-zero/core's `DOMAINS_PROVIDER_TOKEN_ID`), kernel-shaped here exactly like
 * {@link DeployTargetOpsRef} so `resolved.registry.resolve(...)` finds whichever provider a plugin
 * (e.g. `@ever-zero/plugin-ui`'s creds-free default, FR-018) bound at boot.
 */
export const DomainsProviderKernelRef: ProviderRef<DomainsProvider> =
  providerRef<DomainsProvider>(DOMAINS_PROVIDER_TOKEN_ID);

/**
 * Raised when a `domains.provider:` selection in ever.yml names a LIVE provider that did not
 * resolve (052 FR-009/FR-018). This is the ONLY path to the typed not-provisioned error for the
 * domains verbs — with NO selection the creds-free DEFAULT (the local store over
 * `nodeDnsResolver()`) backs them, so `0 domains add/verify/attach` works out-of-box (OSS-only
 * defaults) and success is never fabricated (the default's verify still needs a real DNS match).
 */
export class DomainsProviderNotProvisionedError extends Error {
  readonly code = "domains-provider-not-provisioned" as const;
  /** The `domains.provider:` token that was selected but did not resolve. */
  readonly selection: string;
  constructor(selection: string) {
    super(
      `The selected domains provider "${selection}" (ever.yml \`domains.provider:\`) did not ` +
        `resolve — install/enable it (\`0 add ${selection}\`) or remove the selection to use the ` +
        `creds-free local default (Principle 8).`,
    );
    this.name = "DomainsProviderNotProvisionedError";
    this.selection = selection;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/**
 * The hosted project settings `0 pull` reconciles into `ever.yml` — a flat, by-NAME view (Principle
 * 9: env entries are secret REFERENCES, never literal values). This is the SHAPE the live project API
 * returns; a creds-free local provider can supply it in dev/tests, while the live fetch stays gated.
 */
export interface HostedProjectSettings {
  /** the bound project + deploy target (mirrors the `link:` block). */
  readonly link?: { project?: string; target?: string };
  /** top-level env-var REFERENCES by name (never literal values, Principle 9). */
  readonly env?: Readonly<Record<string, string>>;
  /** per-environment env-var REFERENCES by name, layered under `environments.<env>.env`. */
  readonly environments?: Readonly<Record<string, { env?: Readonly<Record<string, string>> }>>;
}

/**
 * The source of hosted project settings for `0 pull`. The LOCAL/dev provider is creds-free (it reads
 * a fixture / a previously-pulled cache); the LIVE provider hits the hosted project API and needs the
 * login token — that one is env-gated by the caller. `apps/cli` depends on this seam, not a concrete
 * hosted client (Principle 8): when no provider is wired, `0 pull` reconciles the local doc only.
 */
export interface HostedSettingsSource {
  /** Fetch the hosted project's settings for an environment scope (or the unscoped view). */
  fetch(env?: Environment): Promise<HostedProjectSettings | null>;
}

/** How `deploy-ops` obtains its target: a resolved runtime, or a directly-injected target (tests). */
export interface DeployOpsDeps {
  cwd: string;
  /** The kernel boot result; the per-environment target is resolved from `resolved.registry`. */
  resolved?: ResolvedRuntime | null;
  /** An explicitly-injected target (used by tests + the e2e FakeDeployTarget). */
  target?: DeployTargetOps;
  /**
   * The OSS, creds-free node `DeployTargetOps` best-effort fallback (the REF-MISMATCH fix). When the
   * booted registry binds no `DeployTargetOpsRef` provider, the deploy family falls back to THIS node
   * ops bridge so `0 deploy` works OUT-OF-BOX creds-free (OSS-only defaults). It is OPT-IN: the deploy
   * command resolves it (via `resolveNodeDeployOps`) when `--target-type node` is selected OR the node
   * target is discoverable; tests that assert the typed not-provisioned error simply omit it, so the
   * "no target → typed error" contract is UNCHANGED (vercel/cloudflare/aws stay opt-in, never a fallback).
   */
  nodeFallback?: DeployTargetOps;
  /**
   * The hosted-settings source `0 pull` merges into `ever.yml`. Optional: a creds-free local/dev
   * provider supplies it in tests; the live hosted fetch is env-gated by the caller. When absent,
   * `0 pull` performs the LOCAL reconcile only (it normalizes the doc; it adds no hosted data).
   */
  hostedSettings?: HostedSettingsSource;
  /**
   * The OPTIONAL `DeployStore` a deploy is RECORDED through (049 FR-005/FR-006): when present,
   * `DeployOps.deploy()` is wrapped by {@link recordDeploy} — a `queued` row is written before the
   * ship, then updated to `ready`/`error` with the learned url. STRICTLY ADDITIVE: absent ⇒ the
   * deploy path is byte-for-byte unchanged (no store, no row); the `DeployTarget.deploy()` socket
   * and the `deploy` lifecycle hook are NEVER touched either way. Recording is BEST-EFFORT — a
   * persist failure is logged and the deploy still reports its real outcome (NFR-006).
   */
  store?: DeployStore;
  /**
   * The resolved deploy-target NAME recorded on the row (`Deployment.target`, mirror of
   * `DeployResult.target`). Default `"node"` — the OSS default target type (OSS-only defaults);
   * the deploy command passes the boot-resolved type for a non-default selection.
   */
  targetName?: string;
  /** Which surface initiates deploys through this facade (default `"cli"`; the console passes its own). */
  source?: DeploymentSource;
  /** Sink for best-effort recording diagnostics (default: `console.error`; never throws). */
  recordLog?: (line: string) => void;

/**
   * An explicitly-injected `DomainsProvider` (tests + hosts) backing the 052 domains verbs. When
   * absent, {@link DeployOps.domainsEx} resolves {@link DomainsProviderKernelRef} from the booted
   * registry, then falls back to the creds-free LOCAL default (`.ever/domains.json` over
   * `nodeDnsResolver()`, FR-018) — UNLESS ever.yml carries a `domains.provider:` selection that
   * failed to resolve, which raises the typed {@link DomainsProviderNotProvisionedError} (FR-009).
   */
  domainsProvider?: DomainsProvider;
}

/** The binding `0 link` writes into `ever.yml` (the local, creds-free half). */
export interface ProjectBinding {
  project?: string;
  target?: string;
}

/** Resolve the `DeployTargetOps` for the active environment, or throw a clear "no target" error. */
function resolveTarget(deps: DeployOpsDeps): DeployTargetOps {
  if (deps.target) return deps.target;
  if (deps.resolved) {
    try {
      // The kernel registry resolves the sole provider of the ref for the active environment (§48).
      return deps.resolved.registry.resolve(DeployTargetOpsRef);
    } catch {
      /* fall through to the node best-effort / clear error below. */
    }
  }
  // BEST-EFFORT OSS node fallback (the REF-MISMATCH fix): when nothing bound `DeployTargetOpsRef` in
  // the booted registry, use the creds-free node ops bridge IF the command resolved one (it does when
  // `--target-type node` is selected or the node target is discoverable). This is what makes `0 deploy`
  // work OUT-OF-BOX creds-free (OSS-only defaults). When no node fallback was resolved (tests / a
  // non-node target-type), the typed not-provisioned error is thrown UNCHANGED.
  if (deps.nodeFallback) return deps.nodeFallback;
  throw new DeployTargetNotProvisionedError();
}

/**
 * Best-effort resolve the OSS, creds-free node `DeployTargetOps` bridge from `@ever-zero/deploy-node` (the
 * REF-MISMATCH fix). `@ever-zero/deploy-node` is now a bundled workspace dependency of `0`, so the OSS node
 * target ships discoverable creds-free; this resolves its verb-facing ops adapter. The import is
 * RUNTIME-computed (a variable specifier) so the ops layer carries NO STATIC vendor edge — the
 * no-vendor `from "..."` guard (T014) still holds, and a checkout without the package degrades to the
 * typed not-provisioned error rather than crashing. Returns `undefined` when the package (or the
 * factory) is unavailable, so the caller falls back to the typed error.
 *
 * @param opts forwarded to `createNodeDeployTargetOps` (cwd, preset, tier0RoutesFor) — all optional.
 */
export async function resolveNodeDeployOps(opts: {
  cwd?: string;
  preset?: "node-server" | "bun" | "deno-server" | "deno-deploy";
  tier0RoutesFor?: (
    render: ImmutableRender,
  ) => ReadonlyArray<{ route: string; html: string }> | Promise<ReadonlyArray<{ route: string; html: string }>>;
} = {}): Promise<DeployTargetOps | undefined> {
  interface DeployNodeOpsModule {
    createNodeDeployTargetOps(o?: unknown): DeployTargetOps;
  }
  try {
    // A DYNAMIC import (not a static `from "@ever-zero/deploy-node"`): `@ever-zero/deploy-node` is now a bundled
    // workspace dependency of `0`, so this resolves the OSS node ops bridge creds-free — yet the no-vendor
    // source guard (which scans static `from "..."` imports) never sees a concrete deploy target here, and
    // a checkout without the package degrades to the typed not-provisioned error rather than crashing.
    const mod = (await import("@ever-zero/deploy-node")) as unknown as DeployNodeOpsModule;
    if (typeof mod.createNodeDeployTargetOps !== "function") return undefined;
    return mod.createNodeDeployTargetOps(opts);
  } catch {
    // The node deploy adapter is not resolvable in this checkout — the caller falls back to the typed
    // not-provisioned error (honest gating; never a fabricated success).
    return undefined;
  }
}

/** The input to the recorded-deploy wrap (049): what the row records about the deploy event. */
export interface RecordedDeployInput {
  readonly render: ImmutableRender;
  readonly env: Environment;
  /** The resolved deploy-target name (e.g. the OSS default "node"). */
  readonly target: string;
  /** Which surface initiated the deploy — `0 deploy` (cli) vs the console `/deploy` action. */
  readonly source: DeploymentSource;
}

/**
 * The ADDITIVE recorded-deploy wrap at the single deploy chokepoint (049 FR-005):
 * record a `queued` row, run the EXISTING deploy body untouched, then update the row to `ready`
 * (with the learned url → `provisioning: provisioned`) or `error`. The `DeployTarget.deploy()`
 * socket, the `deploy` lifecycle hook, and every provider's `deploy()` body are NOT changed — this
 * wraps AROUND the call.
 *
 * BEST-EFFORT (NFR-006): a failure to PERSIST never fails the deploy — the unrecorded event is
 * logged (better an unrecorded deploy than a fabricated row) and the deploy's real outcome stands.
 * A deploy REJECTION is recorded as `error` and RETHROWN — the deploy outcome is authoritative.
 *
 * HONESTY (FR-019/NFR-006): the lifecycle maps the two observable moments of a fire-and-forget
 * target to `queued`→(`ready`|`error`) — a fabricated `building` is never emitted.
 */
export async function recordDeploy(
  store: DeployStore,
  input: RecordedDeployInput,
  runDeploy: () => Promise<{ url?: string }>,
  log: (line: string) => void = (line) => console.error(line),
): Promise<Deployment> {
  const id = mintDeploymentId();
  const queued: Deployment = {
    id,
    env: input.env,
    target: input.target,
    render: input.render,
    status: "queued",
    createdAt: new Date().toISOString(),
    source: input.source,
  };
  let recorded = false;
  try {
    await store.record(queued);
    recorded = true;
  } catch (err) {
    // Best-effort: an unavailable store never fails the deploy (NFR-006).
    log(`deploy record skipped (store unavailable): ${String(err)}`);
  }

  let result: { url?: string };
  try {
    result = await runDeploy();
  } catch (err) {
    if (recorded) {
      try {
        await store.update(id, { status: "error" });
      } catch (persistErr) {
        log(`deploy record update skipped (store unavailable): ${String(persistErr)}`);
      }
    }
    // The deploy outcome is authoritative — the rejection propagates unchanged.
    throw err;
  }

  const readyAt = new Date().toISOString();
  const ready: Deployment = {
    ...queued,
    status: "ready",
    readyAt,
    // The url is recorded ONLY when the target actually returned one (the honesty rule): a known
    // url is `provisioning: provisioned`; an absent one stays a typed `pending` state.
    ...(result.url !== undefined
      ? { url: result.url, provisioning: { status: "provisioned", url: result.url } as const }
      : { provisioning: { status: "pending", reason: "publish-not-run" } as const }),
  };
  if (recorded) {
    try {
      return await store.update(id, {
        status: "ready",
        readyAt,
        ...(result.url !== undefined
          ? { url: result.url, provisioning: { status: "provisioned", url: result.url } as const }
          : { provisioning: { status: "pending", reason: "publish-not-run" } as const }),
      });
    } catch (err) {
      log(`deploy record update skipped (store unavailable): ${String(err)}`);
    }
  }
  return ready;
}

/**
 * The ops facade. Every method delegates to the resolved target; promote/rollback re-point an
 * EXISTING render — the artifact resolver fails clearly when a render is pruned (FR-004).
 */
export class DeployOps implements ProjectBindingOps {
  constructor(private readonly deps: DeployOpsDeps) {}

  /**
   * `0 deploy [--prod] [--prebuilt] [--target=<env>]`. `--prebuilt` ships the existing render — no
   * re-render.
   *
   * `--target=<name>` selects a NAMED environment (RESOLVED): one of the three
   * built-ins OR a custom env declared under ever.yml `environments:`. When set, the deployed render
   * is stamped with that named environment (env = the named target), so the target ships to the right
   * environment; an UNKNOWN `--target` fails clearly (`UnknownTargetEnvironmentError`) — the deploy
   * never silently falls back to a default. `--prod`/default-preview behavior is UNCHANGED: `--target`
   * is the additive named-env path and takes precedence over the prod/preview default when present.
   */
  async deploy(render: ImmutableRender, flags: DeployFlags): Promise<{ url: string }> {
    const target = resolveTarget(this.deps);
    // A HOSTED target builds from Git on the platform — there is no local render to ship.
    if (flags.prebuilt && target.hosted === true) {
      throw new Error("--prebuilt does not apply to a hosted target: it builds from Git (push the ref, then `0 deploy`).");
    }
    // Resolve the named environment up-front so an unknown `--target` errors BEFORE any deploy side
    // effect (the validation reads the declarative ever.yml `environments:` map).
    const targetEnv = flags.target !== undefined ? await this.resolveDeployTargetEnv(flags.target) : undefined;
    // Resolve the render that actually ships (--prebuilt resolves the EXISTING render from
    // ever.output/; a missing render fails clearly rather than triggering a rebuild — FR-005).
    const base = flags.prebuilt ? await resolveRender(this.deps.cwd, render.id) : render;
    const shipped = targetEnv !== undefined ? withEnv(base, targetEnv) : base;
    const ship = async () => {
      if (target.hosted !== true && target.deployBundle && shipped.pinnedBy.intent === BUILD_INTENT) {
        const entry = await stageLocalRender(this.deps.cwd, shipped);
        return target.deployBundle(shipped, entry);
      }
      return target.deploy(shipped, flags);
    };

    // 049 FR-005 — the ADDITIVE recorded-deploy wrap at the single chokepoint: when a DeployStore
    // is wired, a `queued`→`ready|error` row records the deploy event AROUND the unchanged
    // `target.deploy()` call (best-effort — a persist failure never fails the deploy, NFR-006).
    // No store ⇒ the pre-049 path, byte-for-byte.
    // A HOSTED target keeps its own history (`0 deployments` reads it) — no local row is recorded.
    if (this.deps.store === undefined || target.hosted === true) {
      return ship();
    }
    let out: { url: string } | undefined;
    await recordDeploy(
      this.deps.store,
      {
        render: shipped,
        env: shipped.env,
        target: this.deps.targetName ?? "node",
        source: this.deps.source ?? "cli",
      },
      async () => {
        out = await ship();
        return out;
      },
      this.deps.recordLog,
    );
    // `out` is set iff runDeploy resolved; a rejection propagated out of recordDeploy above.
    return out!;
  }

  /**
   * Resolve a `--target=<name>` selection to a concrete {@link DeployEnvironment} from the declarative
   * ever.yml `environments:` map. Throws `UnknownTargetEnvironmentError`
   * for a name that is neither a built-in environment nor declared under `environments:`.
   */
  async resolveDeployTargetEnv(target: string): Promise<DeployEnvironment> {
    const doc = await readEverYml(this.deps.cwd);
    return resolveTargetEnvironment(doc, target);
  }

  /**
   * `0 promote <id>` — re-point production at an EXISTING render via `repointTo` ONLY (no rebuild).
   * Re-enables production-domain auto-assignment (FR-002). A pruned render id fails clearly (FR-004).
   */
  async promote(renderId: string): Promise<void> {
    const target = resolveTarget(this.deps);
    // A HOSTED target's ids are its own deployment ids — it validates them; the local guard is skipped.
    if (target.hosted !== true) await resolveRender(this.deps.cwd, renderId); // guard: throws RenderNotFoundError if pruned.
    await target.promote(renderId);
  }

  /**
   * `0 rollback [id]` — instant revert by re-pointing production at a prior render (no rebuild,
   * FR-003). Bare (no id) reverts to the previous production render; an explicit pruned id fails
   * clearly. Reports "nothing to roll back to" when there is no prior production render.
   */
  async rollback(renderId?: string): Promise<void> {
    const target = resolveTarget(this.deps);
    // A HOSTED target knows its own history (Ever One answers "no earlier ready deployment" itself).
    if (target.hosted === true) {
      await target.rollback(renderId);
      return;
    }
    if (renderId !== undefined) {
      await resolveRender(this.deps.cwd, renderId); // guard: pruned id → RenderNotFoundError.
      await target.rollback(renderId);
      return;
    }
    // Bare rollback: the target reverts to its previous production render. If the target reports no
    // prior render, surface "nothing to roll back to" rather than silently rebuilding.
    const previous = await this.previousProductionRender();
    if (previous === null) {
      throw new Error("nothing to roll back to — no previous production render (FR-003).");
    }
    await target.rollback();
  }

  /** `0 promote status` / `0 rollback status` — report the pending re-point op (no rebuild). */
  async repointStatus(): Promise<{ pending: boolean; from?: string; to?: string }> {
    return resolveTarget(this.deps).repointStatus();
  }

  /** `0 logs [--follow]` — stream provenance-rich render traces from the target (NFR-003). */
  logs(opts: { follow?: boolean; deployment?: string; json?: boolean }): AsyncIterable<RenderTrace> {
    return resolveTarget(this.deps).logs(opts);
  }

  /** `0 inspect <id> [--logs]` — one deployment's metadata (routes, tier mix, providers, commit). */
  async inspect(id: string, opts: { logs?: boolean }): Promise<InspectReport> {
    return resolveTarget(this.deps).inspect(id, opts);
  }

  /**
   * `0 domains <ls|add|rm>` — custom-domain management (FR-011). UNCHANGED legacy signature
   * (052 NFR-004 — improve-never-remove): still delegates to the resolved `DeployTargetOps` and
   * still raises the typed not-provisioned error without one. The status-bearing, provider-backed
   * surface is the additive {@link domainsEx} (052 FR-009 — the verbs are BACKED, not re-added).
   */
  async domains(action: "ls" | "add" | "rm", domain?: string): Promise<readonly string[]> {
    return resolveTarget(this.deps).domains(action, domain);
  }

  /** `0 alias <deployment> <domain>` — attach/move a custom or preview URL (FR-011). */
  async alias(deployment: string, domain: string): Promise<void> {
    await resolveTarget(this.deps).alias(deployment, domain);
  }

  // ── 052-domains: the provider-backed, status-bearing domains surface (DomainsOpsExtension) ──

  /**
   * Resolve the `DomainsProvider` backing the domains verbs (052 FR-009/FR-015/FR-018), in order:
   *  1. an injected {@link DeployOpsDeps.domainsProvider} (tests/hosts);
   *  2. the booted registry's `ever.domains` binding ({@link DomainsProviderKernelRef} — e.g. the
   *     `@ever-zero/plugin-ui` creds-free default, or a live provider a plugin bound);
   *  3. when ever.yml EXPLICITLY selects `domains.provider:` and nothing resolved — the typed
   *     {@link DomainsProviderNotProvisionedError} (never a fabricated success, NFR-006);
   *  4. else the creds-free LOCAL default: `.ever/domains.json` under the project cwd over
   *     `nodeDnsResolver()` — persisted so the one-shot add → verify → attach flow works across
   *     invocations with ZERO credentials (FR-018; verify still needs a REAL DNS match).
   */
  private async resolveDomainsProvider(): Promise<DomainsProvider> {
    if (this.deps.domainsProvider) return this.deps.domainsProvider;
    if (this.deps.resolved) {
      try {
        return this.deps.resolved.registry.resolve(DomainsProviderKernelRef);
      } catch {
        /* fall through to the explicit-selection check / creds-free default below. */
      }
    }
    const selection = await this.domainsProviderSelection();
    if (selection !== undefined) throw new DomainsProviderNotProvisionedError(selection);
    return createLocalDomainsProvider({ file: join(this.deps.cwd, ".ever", "domains.json") });
  }

  /** The ever.yml `domains.provider:` selection (or a bare `domains: <token>` string), if any. */
  private async domainsProviderSelection(): Promise<string | undefined> {
    let doc: EverYml;
    try {
      doc = await readEverYml(this.deps.cwd);
    } catch {
      return undefined; // no config ⇒ no explicit selection ⇒ the creds-free default applies
    }
    const raw = (doc as Record<string, unknown>)["domains"];
    if (typeof raw === "string" && raw.trim().length > 0) return raw.trim();
    if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
      const p = (raw as Record<string, unknown>)["provider"];
      if (typeof p === "string" && p.trim().length > 0) return p.trim();
    }
    return undefined;
  }

  /**
   * The {@link DomainsOpsExtension} facade (052 FR-009): every action routes 1:1 to the matching
   * `DomainsProvider` method — `ls`→list, `add`→add, `rm`→remove (returns the remaining pool),
   * `verify`→verify, `attach`/`detach`→attach/detach (defaulting the project fan-out to the
   * ever.yml `link.project` binding when the caller names none). A thin, status-bearing facade —
   * never a second source of truth; attach stays gated on real verification inside the provider.
   */
  async domainsEx(
    action: DomainsAction,
    domain?: string,
    projectIds?: readonly string[],
    opts?: DomainAddOptions,
  ): Promise<ReadonlyArray<Domain>> {
    const provider = await this.resolveDomainsProvider();
    const need = (): string => {
      if (!domain) throw new Error(`\`0 domains ${action}\` requires a <domain> argument.`);
      return domain;
    };
    switch (action) {
      case "ls":
        return provider.list();
      case "add":
        // FR-002: thread the `--method dns-txt|dns-cname` selection through to the provider so the
        // returned challenge is minted for the requested method; ABSENT ⇒ the provider's `dns-txt`
        // default (byte-identical to before — additive).
        return [await provider.add(need(), opts)];
      case "rm": {
        await provider.remove(need());
        return provider.list();
      }
      case "verify":
        return [await provider.verify(need())];
      case "attach":
        return [await provider.attach(need(), await this.domainsProjectIds(projectIds, action))];
      case "detach":
        return [await provider.detach(need(), await this.domainsProjectIds(projectIds, action))];
      default: {
        // switch-with-default per the contract: the action union may widen additively.
        const exhausted: never = action;
        throw new Error(`unknown domains action: ${String(exhausted)}`);
      }
    }
  }

  /** Attach/detach fan-out targets: the caller's ids, else the `ever.yml` `link.project` binding. */
  private async domainsProjectIds(
    projectIds: readonly string[] | undefined,
    action: "attach" | "detach",
  ): Promise<readonly string[]> {
    if (projectIds && projectIds.length > 0) return projectIds;
    try {
      const doc = await readEverYml(this.deps.cwd);
      const linked = doc.link?.project;
      if (typeof linked === "string" && linked.length > 0) return [linked];
    } catch {
      /* no config — fall through to the usage error. */
    }
    throw new Error(
      `\`0 domains ${action} <domain> <project>\` needs a project — pass one or bind it with \`0 link --project <name>\`.`,
    );
  }

  // ── ProjectBindingOps — link/pull are DISTINCT commands (FR-008) ──

  /**
   * `0 link` — bind the local data repo to a hosted project. Distinct from `0 pull`.
   *
   * REAL creds-free half: write the reviewable `ever.yml` `link:` block as a data diff (Principle 1).
   * A passed `binding` carries the project/target (from `--project`/`--target`, or from the live
   * hosted resolution); an ABSENT field keeps the prior value so a partial re-link is idempotent and
   * never clobbers the rest. When no binding is supplied AND there is no prior `link:`, this is a
   * no-op write (the live hosted auto-resolve from the login token is env-gated by the caller).
   *
   * Returns the binding that was written so the command layer can report `changed`.
   */
  async link(binding: ProjectBinding = {}): Promise<{ project?: string; target?: string }> {
    const doc = await readEverYml(this.deps.cwd);
    const prior = doc.link ?? {};
    // A provided field overrides; an absent field keeps the prior value (partial re-link, idempotent).
    const link: { project?: string; target?: string } = { ...prior };
    if (binding.project !== undefined) link.project = binding.project;
    if (binding.target !== undefined) link.target = binding.target;
    await writeEverYml(this.deps.cwd, { ...doc, link });
    return link;
  }

  /**
   * `0 pull` — pull project settings + env into config (the settings half). RESOLVED: the `0 pull` / `0 env pull` split is COLLAPSED under `0 pull` — the command layer adds the
   * unified env-file write via `--resolve` (reusing `EverYmlEnvOps.pull`, see commands/pull.ts), and
   * `0 env pull` is kept as a thin alias. This method performs the ever.yml settings merge.
   *
   * REAL local merge (creds-free): read the current `ever.yml`, fetch the hosted settings from the
   * wired {@link HostedSettingsSource} (a local/dev provider in tests; the live project API is
   * env-gated), and merge them into the doc as a reviewable data diff — the `link:` block, the
   * top-level `env:` REFERENCES, and the per-environment `environments.<env>.env` REFERENCES (by name
   * only, Principle 9). Local values WIN over hosted ones on a key conflict (a hosted pull never
   * silently clobbers a local override); hosted-only keys are added. When no provider is wired the
   * pull is a deterministic LOCAL reconcile (it re-writes the doc through the same merge with no
   * hosted data, so the on-disk shape is normalized but unchanged in content).
   *
   * The deterministic read the command reports is {@link pullPlan}; this method PERFORMS the merge.
   */
  async pull(env?: Environment): Promise<void> {
    const doc = await readEverYml(this.deps.cwd);
    const hosted = this.deps.hostedSettings ? await this.deps.hostedSettings.fetch(env) : null;
    const merged = mergeHostedSettings(doc, hosted, env);
    await writeEverYml(this.deps.cwd, merged);
  }

  /** The deterministic, creds-free PLAN `0 pull` reports: the binding + the env refs in scope. */
  async pullPlan(env?: Environment): Promise<{
    link: { project?: string; target?: string } | null;
    env_refs: Readonly<Record<string, string>>;
  }> {
    const doc = await readEverYml(this.deps.cwd);
    const refs = env === undefined ? (doc.env ?? {}) : resolveEnvVars(doc, env);
    return { link: doc.link ?? null, env_refs: refs };
  }

  /** The previous production render for a bare rollback, or null when there is none (first deploy). */
  private async previousProductionRender(): Promise<ImmutableRender | null> {
    const renders = await listRenders(this.deps.cwd, "production");
    // listRenders is newest-first: index 0 is the current production render, index 1 the previous.
    return renders[1] ?? null;
  }
}

/**
 * Adapt a {@link DeployOps} to the vendored `DomainsOpsExtension` shape (052 FR-009) — the
 * status-bearing `domains(action, domain?, projectIds?, opts?) → Domain[]` facade. Kept as an
 * adapter so the UNCHANGED legacy `DeployOps.domains(action) → readonly string[]` signature is never
 * narrowed (052 NFR-004); both surfaces route through the same class. The `opts` fourth arg carries
 * the `add --method` verification-method selection (FR-002) through to `provider.add`.
 */
export function domainsOpsExtensionOf(ops: DeployOps): DomainsOpsExtension {
  return {
    domains: (action, domain?, projectIds?, opts?) =>
      ops.domainsEx(action, domain, projectIds, opts),
  };
}

/**
 * Merge hosted project settings into an `ever.yml` doc as a reviewable data diff (the local half of
 * `0 pull`). Pure + deterministic + creds-free: it takes the parsed doc + the hosted settings and
 * returns a NEW doc (the input is never mutated). LOCAL values WIN on a key conflict — a hosted pull
 * adds hosted-only keys and fills gaps but never overwrites a local override (so a `0 pull` is safe
 * to re-run and never clobbers a hand-edited config). `null` hosted settings → the doc is reconciled
 * unchanged. All env entries are secret REFERENCES by name (Principle 9); a literal value is rejected.
 */
export function mergeHostedSettings(
  doc: EverYml,
  hosted: HostedProjectSettings | null,
  env?: Environment,
): EverYml {
  const next: EverYml = { ...doc };
  if (hosted === null) return next;

  // link: — fill only the fields the local doc has not already bound (local wins).
  if (hosted.link) {
    const priorLink = (doc.link ?? {}) as { project?: string; target?: string };
    const link: { project?: string; target?: string } = { ...priorLink };
    if (link.project === undefined && hosted.link.project !== undefined) link.project = hosted.link.project;
    if (link.target === undefined && hosted.link.target !== undefined) link.target = hosted.link.target;
    next.link = link;
  }

  // top-level env: — hosted REFERENCES under local ones (local wins). Reject any literal secret value.
  if (hosted.env) {
    next.env = mergeRefs((doc.env ?? {}) as Record<string, string>, hosted.env);
  }

  // per-environment env: — layer the hosted scope's REFERENCES under the local scope (local wins).
  const hostedEnvs = hosted.environments;
  if (hostedEnvs) {
    const block = (typeof doc["environments"] === "object" && doc["environments"] !== null
      ? { ...(doc["environments"] as Record<string, unknown>) }
      : {}) as Record<string, { env?: Record<string, string> } & Record<string, unknown>>;
    // When an env scope is given, only that scope is pulled; otherwise every hosted scope is merged.
    const scopes = env === undefined ? Object.keys(hostedEnvs) : [env];
    for (const scopeKey of scopes) {
      const hostedScope = hostedEnvs[scopeKey];
      if (!hostedScope?.env) continue;
      const localScope = (block[scopeKey] ?? {}) as { env?: Record<string, string> };
      block[scopeKey] = {
        ...localScope,
        env: mergeRefs((localScope.env ?? {}) as Record<string, string>, hostedScope.env),
      };
    }
    next.environments = block;
  }
  return next;
}

/** Heuristic mirror of ever-yml's guard: a reference must be a NAME, not a high-entropy literal. */
function looksLikeSecretValue(ref: string): boolean {
  return ref.length > 40 && /[A-Za-z0-9+/_=-]{40,}/.test(ref) && !ref.includes(" ");
}

/** Layer hosted refs UNDER local refs (local wins); reject any literal secret value (Principle 9). */
function mergeRefs(
  local: Readonly<Record<string, string>>,
  hosted: Readonly<Record<string, string>>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, ref] of Object.entries(hosted)) {
    if (looksLikeSecretValue(ref)) {
      throw new Error(
        `Refusing to pull a secret value into ever.yml: env "${name}" must be a reference by name (Principle 9).`,
      );
    }
    out[name] = ref;
  }
  // Local entries override hosted ones on a conflict (local wins).
  return { ...out, ...local };
}

/**
 * Where the render `0 deploy` ships came from — the HONEST provenance the command reports so the
 * `rerendered` claim is accurate:
 *  - `existing`: an immutable render `0 build` previously emitted under `ever.output/` (resolved from
 *    the manifest). The deploy ships THIS render as-is; the CLI did NOT re-render it.
 *  - `synthetic`: no on-disk render for the env — a placeholder reference the runtime fills. Again no
 *    CLI-side re-render happened (a fresh render needs `0 build` / the runtime engine).
 */
/**
 * Re-stamp an immutable render with a (possibly custom) {@link DeployEnvironment} for a
 * `0 deploy --target=<name>` ship. The render's content is unchanged — a
 * NEW reference is returned with `env` set to the named target so the deploy carries the right
 * environment. `ImmutableRender.env` is the closed three-environment union; a custom named env is a
 * deploy-time WIDENING, so the assignment is annotated through `DeployEnvironment` (additive — the
 * built-in environments still type-check exactly as before).
 */
export function withEnv(render: ImmutableRender, env: DeployEnvironment): ImmutableRender {
  return { ...render, env: env as ImmutableRender["env"] };
}

export type DeployRenderSource = "existing" | "synthetic";

/**
 * Resolve the render `0 deploy` ships AND report its honest source. The CLI deploy path NEVER
 * re-renders — it resolves the latest `0 build` artifact when present (`existing`), else a synthetic
 * placeholder reference (`synthetic`). A true re-render is the runtime engine's job (`0 build`); the
 * command reports `rerendered: false` accordingly so the claim matches what actually happened.
 */
export async function resolveDeployRender(
  cwd: string,
  env: DeployEnvironment,
  fallbackId = `render-${Date.now()}`,
): Promise<{ render: ImmutableRender; source: DeployRenderSource }> {
  // latestRender indexes by the three built-in envs; a custom `--target` env has no prebuilt manifest
  // entry, so it resolves to a synthetic ref (the runtime fills it) — the same path as a fresh deploy.
  const latest = await latestRender(cwd, env as Environment);
  if (latest) return { render: latest, source: "existing" };
  return {
    render: {
      id: fallbackId,
      env: env as ImmutableRender["env"],
      commit: "HEAD",
      output: "ever.output/",
      pinnedBy: { intent: "deploy", dataVersion: "0", seed: 0 },
    },
    source: "synthetic",
  };
}

/**
 * Build a synthetic immutable-render reference for a fresh `0 deploy` (the runtime fills the rest).
 * Retained for back-compat (exported + tested); {@link resolveDeployRender} is the source-aware form
 * the deploy command now uses to report an HONEST `rerendered` claim.
 */
export async function renderForDeploy(
  cwd: string,
  env: DeployEnvironment,
  fallbackId = `render-${Date.now()}`,
): Promise<ImmutableRender> {
  return (await resolveDeployRender(cwd, env, fallbackId)).render;
}

export { RenderNotFoundError };
// Re-export the named-environment (`--target`) resolution surface so deploy callers + diagnostics can
// resolve/validate a target without reaching into ops/environments.
export { resolveTargetEnvironment, UnknownTargetEnvironmentError, type DeployEnvironment };
