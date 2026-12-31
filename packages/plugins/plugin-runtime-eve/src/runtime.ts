/**
 * @ever-zero/plugin-runtime-eve · runtime.ts — `EveRuntimeProvider ⊨ RuntimeProvider` (035 + 043).
 *
 * Role: the runtime the plugin registers behind the 035 `AgentRuntimeRef`. It implements the LANDED
 *   `RuntimeProvider` (capabilities, boot/attach/teardown, `requestFacet`, optional sessions/channels/
 *   schedules facets, `requiredArtifacts` hand-off) AND the contract's additive `EveRuntime` surface
 *   (`run`/`stream`/`dispose` aliases). The run mode is resolved ONCE at boot from `RuntimeCtx.options`
 *   (the `runtime.eve` block) and the run path is identical across modes — `boot` dispatches to
 *   `service/supervise` (subprocess) or `service/attach` (attach/remote). `requestFacet` returns the
 *   `eve/client`-backed `AgentProvider` (Untrusted Output; P6). Teardown is idempotent (NFR-008).
 *
 * INTEGRATION: drives Eve through its public surface only (`eve/client` + `/eve/v1`); no Eve type
 *   crosses `@ever-zero/core` (the facets expose only `@ever-zero/core` shapes; NFR-005). Opt-in only.
 *
 * FR/CON: FR-001 (provide the runtime seam), FR-008/FR-009/FR-010 (request path + lifecycle + run
 *   modes), FR-013 (honest capabilities), FR-014/P6 (Untrusted output), NFR-008 (idempotent teardown).
 *
 * THIS UNIT (U7 — EveRuntime + plugin + index): T030 lands the runtime. `boot` resolves the run mode
 *   ONCE (from the parsed config) and builds + starts the matching `EveServiceSupervisor`
 *   (supervise/attach); `requestFacet` returns the `createEveRequestFacet` provider over a thunk that
 *   yields the running narrow `EveClientApi`; `capabilities` delegates to `capabilitiesFor`; the
 *   `sessions`/`channels`/`schedules` facets are derived from the resolved config + the running client;
 *   `requiredArtifacts` delegates to `declareEveManifest` (037 hand-off; never generates); `teardown`
 *   (and its `dispose` alias) reap the supervisor idempotently.
 *
 * OFFLINE/CREDS-FREE: the service deps (`spawn`, `makeClient`, `readiness`) may be INJECTED through
 *   `RuntimeCtx.options` so the suite drives a SCRIPTED FAKE `eve/client` + an injected spawn with no
 *   real `eve start`. In production those keys are absent and the runtime defaults to a `node:child_process`
 *   spawn (lazy-loaded) + `loadEveClient` (the real `eve/client` adapter).
 *
 * NOTE: the class is exported as the VALUE `EveRuntimeProvider` to avoid clashing with the contract's
 *   `EveRuntime` TYPE (re-exported from index); the index also re-exports the type. Additive + clear.
 */

import type {
  AgentProvider,
  ChannelFacet,
  Delta,
  GenOpts,
  Output,
  Prompt,
  RuntimeCapabilities,
  PageLayoutPlanner,
  RuntimeCtx,
  ScheduleFacet,
  Session,
  SessionFacet,
} from "@ever-zero/core";
import type {
  ArtifactTarget,
  RequiredArtifact,
  RequiredArtifactsManifest,
} from "@ever-zero/core";
import type {
  FactBundle,
  MaterializationProvider,
  MaterializedArtifact,
  TargetContext,
} from "@ever-zero/core";
import { unwrap } from "@ever-zero/core";

import type { EveRuntime, EveRuntimeHandle, EveServiceSupervisor } from "./contract.js";
import { type EveConfig, parseEveConfig } from "./config.js";
import { capabilitiesFor } from "./capabilities.js";
import { createEveRequestFacet } from "./request-facet.js";
import { eveChannelDescriptors } from "./channels-bridge.js";
import { eveScheduleDescriptors } from "./schedules.js";
import { declareEveManifest, EVE_TARGET_ID } from "./manifest.js";
import { emitRuntimeSpan, EVE_SPAN_NAMES } from "./trace.js";
import {
  createSupervisedService,
  type InjectedSpawn,
  type SpawnedChild,
  type SuperviseReadinessOptions,
} from "./service/supervise.js";
import { createAttachedService } from "./service/attach.js";
import type { EveClientApi, EveClientOptions, EveSession } from "./service/eve-client.js";
import type { ApplicationDataPolicy, ApplicationDataReader } from "@ever-zero/core";
import { serviceDataReader } from "./service/application-data.js";
import { callerClient, checkServiceOrigin, type EveCallerAuth } from "./service/caller.js";
import { loadEveClient } from "./service/eve-client.js";

/**
 * The typed reload directive the runtime surfaces on a regenerate-triggered reload (CL-6; honest seam).
 * In subprocess mode a fresh `boot` after `teardown` IS the clean child restart (development uses the
 * `eve dev` watch); in attach/remote the runtime does NOT own the service lifecycle, so it surfaces a
 * typed `redeploy-required` — never a silent no-op, never a fabricated restart.
 */
export interface EveReloadDirective {
  readonly kind: "watch" | "restart" | "redeploy-required";
  /** A human-readable rationale (diagnostics; secret-free). */
  readonly detail: string;
}

/** A sink that persists one materialized Eve `agent/` artifact into the codegen out dir (P1). */
export type WriteArtifact = (artifact: MaterializedArtifact) => Promise<void>;

/** The optional, injectable service deps a host/test may thread through `RuntimeCtx.options` (offline). */
interface InjectedServiceDeps {
  /** Inject a spawn (subprocess mode) — a fake in creds-free tests; defaults to `node:child_process`. */
  readonly spawn?: InjectedSpawn;
  /** Inject an `eve/client` factory — a fake in creds-free tests; defaults to {@link loadEveClient}. */
  readonly makeClient?: (options: EveClientOptions) => Promise<EveClientApi> | EveClientApi;
  /** Override the readiness budget (tests use a tiny budget to gate fast). */
  readonly readiness?: SuperviseReadinessOptions;
  /** Run `eve dev` (watch) instead of `eve build`+`eve start` (development; subprocess only). */
  readonly dev?: boolean;
  /**
   * The active 037 `MaterializationProvider` (the generation engine), or `undefined` when
   * materialization is OFF. When present, `boot` DECLARES `EVE_REQUIRED_ARTIFACTS` to it and writes the
   * produced stub artifacts into `codegen.outDir` BEFORE the supervised `eve build`. The engine OWNS
   * produce/eval-gate/cache; the runtime generates nothing itself (FR-005; CON-002).
   */
  readonly materialization?: MaterializationProvider;
  /** The 037 manifest-time context (presence/shape only; never fact bytes). Required for the hand-off. */
  readonly targetContext?: TargetContext;
  /** Persist one produced artifact into `codegen.outDir`; defaults to a lazy `node:fs` writer. */
  readonly writeArtifact?: WriteArtifact;
}

/** Read the optional injected service deps off the (opaque) boot options block. */
function injectedDeps(options: Record<string, unknown>): InjectedServiceDeps {
  const spawn = options["spawn"];
  const makeClient = options["makeClient"];
  const readiness = options["readiness"];
  const dev = options["dev"];
  const materialization = options["materialization"];
  const targetContext = options["targetContext"];
  const writeArtifact = options["writeArtifact"];
  return {
    ...(typeof spawn === "function" ? { spawn: spawn as InjectedSpawn } : {}),
    ...(typeof makeClient === "function"
      ? { makeClient: makeClient as InjectedServiceDeps["makeClient"] }
      : {}),
    ...(readiness !== null && typeof readiness === "object"
      ? { readiness: readiness as SuperviseReadinessOptions }
      : {}),
    ...(typeof dev === "boolean" ? { dev } : {}),
    ...(materialization !== null &&
    typeof materialization === "object" &&
    typeof (materialization as MaterializationProvider).requiredArtifacts === "function"
      ? { materialization: materialization as MaterializationProvider }
      : {}),
    ...(targetContext !== null && typeof targetContext === "object"
      ? { targetContext: targetContext as TargetContext }
      : {}),
    ...(typeof writeArtifact === "function"
      ? { writeArtifact: writeArtifact as WriteArtifact }
      : {}),
  };
}

/**
 * Lazily resolve the production `spawn` from `node:child_process` (kept lazy so importing the runtime
 * imposes no node-child-process cost on the native hot path; NFR-001). Adapts node's `ChildProcess` to
 * the narrow {@link SpawnedChild} surface the supervisor drives.
 */
async function defaultSpawn(): Promise<InjectedSpawn> {
  const { spawn } = await import("node:child_process");
  const { createRequire } = await import("node:module");
  const { resolve, dirname } = await import("node:path");
  return (_command, args, opts): SpawnedChild => {
    // Resolve the installed peer directly, including on Windows where .cmd needs a shell.
    const project = createRequire(resolve(opts.cwd ?? ".", "package.json"));
    const cli = resolve(dirname(project.resolve("eve/package.json")), "bin", "eve.js");
    const child = spawn(process.execPath, [cli, ...args], {
      ...(opts.cwd === undefined ? {} : { cwd: opts.cwd }),
      ...(opts.env === undefined ? {} : { env: { ...opts.env } }),
      stdio: "inherit",
    });
    return {
      ...(child.pid === undefined ? {} : { pid: child.pid }),
      kill: (signal?: NodeJS.Signals): boolean => child.kill(signal),
      on: (event, listener): void => {
        child.once("error", () => listener(1, null));
        child.once(event, (code: number | null, signal: NodeJS.Signals | null) => {
          listener(code, signal);
        });
      },
    };
  };
}

/**
 * Lazily resolve the production artifact writer from `node:fs`/`node:path` (kept lazy so importing the
 * runtime imposes no fs cost on the native hot path; NFR-001). Creates the parent dir + writes the
 * produced bytes — the artifact lands ONLY under the gitignored build dir (P1; never `.ever/`).
 */
async function defaultWriteArtifact(): Promise<WriteArtifact> {
  const { lstat, mkdir, rename, writeFile } = await import("node:fs/promises");
  const { dirname, parse, resolve, sep } = await import("node:path");
  return async ({ path, bytes }) => {
    // The operator owns the build root. Never follow pre-existing links into other projects.
    const dest = resolve(path);
    const parent = dirname(dest);
    let cursor = parse(parent).root;
    for (const part of parent.slice(cursor.length).split(sep)) {
      cursor = resolve(cursor, part);
      try {
        await mkdir(cursor);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
      const entry = await lstat(cursor);
      if (entry.isSymbolicLink() || !entry.isDirectory() || part.toLowerCase() === ".ever") {
        throw new Error("Unsafe project directory for service artifacts.");
      }
    }
    // A same-directory rename replaces the entry without modifying a linked file.
    const pending = dest + "." + crypto.randomUUID() + ".tmp";
    await writeFile(pending, bytes, { flag: "wx" });
    await rename(pending, dest);
  };
}

/**
 * The Eve runtime provider. Implements the contract `EveRuntime` (which extends the landed
 * `RuntimeProvider`). The run mode is resolved ONCE at construction (from the parsed config); `boot`
 * builds + starts the matching supervisor and the request path never re-decides (§75.3).
 */
export class EveRuntimeProvider implements EveRuntime {
  /** The boot context resolved once at construction (the `runtime.eve` options block + secrets). */
  private readonly ctx: RuntimeCtx;
  /** The parsed `runtime.eve` config — the SINGLE source of the run mode + options (resolved once). */
  private readonly config: EveConfig;
  /** The injectable, offline-friendly service deps (a fake spawn/client in creds-free tests). */
  private readonly deps: InjectedServiceDeps;

  /** The running service supervisor (set after `boot`); owns the Eve service lifetime. */
  private supervisor: EveServiceSupervisor | undefined;
  /** The running narrow `EveClientApi` (set after `boot`); the request facet resolves it lazily. */
  private client: EveClientApi | undefined;
  /** Idempotency latch — `teardown`/`dispose` reap exactly once (NFR-008). */
  private tornDown = false;

  private readonly callerAuth?: EveCallerAuth;

  constructor(ctx: RuntimeCtx, callerAuth?: EveCallerAuth) {
    this.callerAuth = callerAuth;
    this.ctx = ctx;
    this.config = parseEveConfig(ctx.options);
    this.deps = injectedDeps(ctx.options);
  }

  /** Honest capabilities per run mode (FR-013) — delegated to the pure {@link capabilitiesFor}. */
  get capabilities(): RuntimeCapabilities {
    return capabilitiesFor(this.config);
  }

  /**
   * Start/connect the engine (FR-009/FR-010). The run mode is resolved ONCE (from `this.config`):
   *   - `subprocess` (default): build + start a supervised child via the injected (or default) spawn;
   *   - `attach`/`remote`: connect to `EVE_BASE_URL` (by name) and spawn nothing (fail loud if absent).
   * Returns a `service`-kind handle echoing the SAME reachable `/eve/v1` origin (never fabricated).
   */
  async boot(ctx: RuntimeCtx): Promise<EveRuntimeHandle> {
    void ctx; // boot context already captured at construction; the signature matches the seam.
    this.tornDown = false;

    const factory =
      this.deps.makeClient ??
      ((options: EveClientOptions): Promise<EveClientApi> => loadEveClient(options));

    const makeClient = (options: EveClientOptions) => {
      if (this.callerAuth) checkServiceOrigin(options.baseUrl);
      return factory(options);
    };

    if (this.config.mode === "attach" || this.config.mode === "remote") {
      const supervisor = createAttachedService({
        config: this.config,
        makeClient,
        resolveSecret: this.ctx.secret,
        ...(this.deps.readiness === undefined ? {} : { readiness: this.deps.readiness }),
      });
      await supervisor.startOrAttach();
      this.supervisor = supervisor;
    } else {
      const spawn = this.deps.spawn ?? (await defaultSpawn());
      const projectDir = this.config.codegen?.outDir ?? "ever.output/eve";
      // 037 HAND-OFF (FR-005; CON-002): when the materialization engine is wired, DECLARE the Eve
      // manifest + write the produced stub artifacts INTO projectDir (= codegen.outDir) BEFORE the
      // supervised `eve build`. The runtime GENERATES NOTHING itself — the 037 engine owns
      // produce/eval-gate/cache; here we only declare, receive, and persist into the gitignored build
      // dir (never `.ever/`; P1). Materialization OFF ⇒ this is skipped and boot is unchanged.
      await this.materializeAgentArtifacts(projectDir);
      const supervisor = createSupervisedService({
        checkPort: this.deps.spawn === undefined,
        config: this.config,
        projectDir,
        spawn,
        makeClient,
        resolveSecret: this.ctx.secret,
        ...(this.deps.dev === undefined ? {} : { dev: this.deps.dev }),
        ...(this.deps.readiness === undefined ? {} : { readiness: this.deps.readiness }),
      });
      await supervisor.startOrAttach();
      this.supervisor = supervisor;
    }

    // Resolve the running client ONCE against the now-reachable origin (the request facet reuses it).
    try {
      const authHeaders = this.supervisor.authHeaders();
      const probe = await makeClient({
        baseUrl: this.supervisor.baseUrl,
        ...(Object.keys(authHeaders).length ? { authHeaders } : {}),
      });
      this.client = this.callerAuth ? callerClient(this.supervisor.baseUrl, this.callerAuth, probe) : probe;
    } catch (error) {
      await this.supervisor.stop();
      throw error;
    }

    // Observability (FR-015): record which runtime is active + the run mode once the service is up.
    // The base URL is a non-secret origin (already echoed in the handle); no secret VALUE is emitted.
    emitRuntimeSpan(this.ctx.trace, EVE_SPAN_NAMES.boot, {
      runtime: "eve",
      mode: this.config.mode,
    });

    return { kind: "service", baseUrl: this.supervisor.baseUrl };
  }

  /**
   * Wire optional facets (channels/schedules) onto a booted handle (FR-006/FR-007). The facets are
   * derived purely from the resolved config; there is no per-request decision here. No-op-safe.
   */
  attach(_h: EveRuntimeHandle): Promise<void> {
    // The channels/schedules facets are config-pure (035 ChannelFacet/ScheduleFacet); nothing dynamic
    // to wire at attach time today (the 038 bridge lands additively — channels-bridge.ts). No-op-safe.
    return Promise.resolve();
  }

  /** Tear down the engine; idempotent (subprocess: reap child; attach/remote: no-op). NFR-008. */
  async teardown(_h: EveRuntimeHandle): Promise<void> {
    if (this.tornDown) return;
    this.tornDown = true;
    if (this.supervisor !== undefined) {
      await this.supervisor.stop();
    }
    this.client = undefined;
    // Observability (FR-015): record the service teardown (the idempotent first call only).
    emitRuntimeSpan(this.ctx.trace, EVE_SPAN_NAMES.teardown, {
      runtime: "eve",
      mode: this.config.mode,
    });
  }

  /**
   * The request-path facet — the `eve/client`-backed `AgentProvider` (Untrusted Output; P6). The
   * facet resolves the running client lazily (after boot); it speaks only `@ever-zero/core` shapes (NFR-005).
   */
  requestFacet(_h: EveRuntimeHandle): AgentProvider {
    // Observability (FR-015): record the eve/client request subtree is being entered (secret-free).
    emitRuntimeSpan(this.ctx.trace, EVE_SPAN_NAMES.request, { runtime: "eve", mode: this.config.mode });
    return createEveRequestFacet(() => this.requireClient());
  }

  /** Use a new, scoped service session for each approved page request. */
  pagePlanner(timeoutMs = 30_000): PageLayoutPlanner {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 3_600_000) {
      throw new TypeError("Invalid page planning timeout");
    }
    return async (request, signal) => {
      const timeout = AbortSignal.timeout(timeoutMs);
      const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
      try {
        stop.throwIfAborted();
        const client = this.requireClient();
        const session = await client.createSession(undefined, stop);
        let layout: unknown;
        try {
          if (!session.planPage || !session.end || this.requireClient() !== client) throw new Error();
          stop.throwIfAborted();
          layout = await session.planPage(request, stop);
        } finally {
          await session.end?.();
        }
        stop.throwIfAborted();
        if (this.requireClient() !== client) throw new Error();
        return layout;
      } catch {
        throw new Error("Page service unavailable");
      }
    };
  }

  /** Contract alias: one Ever Zero render request → one Eve turn (Untrusted Output). */
  run(p: Prompt, o?: GenOpts): Promise<Output> {
    return createEveRequestFacet(() => this.requireClient()).generate(p, o);
  }

  /** Contract alias: stream one Eve turn as `Delta`s, terminating in one `final`. */
  stream(p: Prompt, o?: GenOpts): AsyncIterable<Delta> {
    return createEveRequestFacet(() => this.requireClient()).stream(p, o);
  }

  /** Contract alias of teardown: dispose the booted handle (idempotent). */
  dispose(h: EveRuntimeHandle): Promise<void> {
    return this.teardown(h);
  }

  /**
   * Eve's durable sessions facet (FR-005) — present always (Eve owns durable session→turn→step). Each
   * session's per-turn facet is the request facet scoped to the running client; the durable-resume
   * protocol is Eve's concern (035 CL-2). The narrow `EveClientApi` opens/resumes sessions by id.
   */
  readonly sessions: SessionFacet = {
    openSession: async (h, id): Promise<Session> => {
      void h;
      const eveSession = await this.requireClient().createSession(id);
      return this.toSession(eveSession);
    },
    resumeSession: async (h, id): Promise<Session> => {
      void h;
      const eveSession = await this.requireClient().createSession(id);
      return this.toSession(eveSession);
    },
    closeSession: async (session): Promise<void> => {
      const current = this.opened.get(session)?.handle;
      if (!current) return;
      await current.end?.();
      this.opened.delete(session);
    },
  };

  /** Eve's inbound channels facet (035 `ChannelFacet`; feeds the 038 bridge). Config-pure, deterministic. */
  readonly channels: ChannelFacet = {
    list: () => eveChannelDescriptors(this.config),
  };

  /** Eve's schedules facet (035 `ScheduleFacet`). Surfaced in every mode; firing owner is on capabilities. */
  readonly schedules: ScheduleFacet = {
    list: () => eveScheduleDescriptors(this.config),
  };

  /**
   * For this code-shaped runtime: the Eve `agent/` artifacts it needs — the 035 hand-off shape
   * (FR-008/CON-002). The seam receives an opaque {@link ArtifactTarget}; the layout-rich 037 manifest
   * (with per-concept tool/connection/skill slots) is declared SEPARATELY via the registered
   * `EveMaterializationTarget.declareManifest` ({@link declareEveManifest}). Here we surface the
   * always-on Eve `agent/` root artifacts, mapped into the coarse 035 {@link RequiredArtifact} kinds.
   * The 037 engine OWNS production; this declares only (never generates; P1).
   */
  requiredArtifacts(target: ArtifactTarget): RequiredArtifactsManifest {
    void target; // the seam's opaque target name; the Eve target id is the canonical `runtime:eve`.
    const artifacts: readonly RequiredArtifact[] = Object.freeze([
      { path: "agent/agent.ts", kind: "agent" },
      { path: "agent/instructions.md", kind: "agent" },
      { path: "agent/sandbox.ts", kind: "agent" },
    ] satisfies RequiredArtifact[]);
    return { target: { name: EVE_TARGET_ID }, artifacts };
  }

  /**
   * The typed reload directive (CL-6; honest seam) the host consults on a regenerate-triggered reload:
   *   - subprocess + dev:  `watch`            — the `eve dev` watch reloads in place;
   *   - subprocess + prod: `restart`          — a clean child restart (teardown → boot);
   *   - attach/remote:     `redeploy-required` — the runtime does not own the service; never fabricates.
   */
  reloadDirective(): EveReloadDirective {
    if (this.config.mode === "attach" || this.config.mode === "remote") {
      return {
        kind: "redeploy-required",
        detail:
          "attach/remote run mode does not own the Eve service lifecycle; a regenerate requires an " +
          "out-of-band redeploy of the attached service.",
      };
    }
    if (this.deps.dev === true) {
      return { kind: "watch", detail: "the `eve dev` watch rebuilds + reloads in place on regenerate." };
    }
    return { kind: "restart", detail: "subprocess production reload is a clean supervised child restart." };
  }

  /**
   * Declare the Eve `agent/` manifest to the 037 engine and persist the produced stub artifacts into
   * `projectDir` (= `codegen.outDir`) — a NO-OP when materialization is OFF (no provider injected). The
   * runtime generates nothing itself; the engine owns produce/eval-gate/cache. The produced bytes are
   * born `Untrusted` (the §58 gate clears them downstream); they land ONLY under the gitignored build
   * dir, never `.ever/` (P1). Idempotent + creds-free in the test path (the engine + writer are fakes).
   */
  private async materializeAgentArtifacts(projectDir: string): Promise<void> {
    const provider = this.deps.materialization;
    if (provider === undefined) return; // materialization OFF — boot is unchanged (additive; FR-005).

    const tctx =
      this.deps.targetContext ??
      ({ layout: { where: () => undefined }, config: {}, capabilities: new Set<string>() } as TargetContext);

    // STEP 1 — DECLARE the Eve agent/ manifest to the engine (it records + owns the work-list).
    provider.requiredArtifacts(EVE_TARGET_ID, tctx);

    // STEP 3 — RECEIVE the produced artifacts (born Untrusted). The fake engine returns deterministic
    // stub bytes per declared path; a real engine runs deterministic templating / constrained AI / copy.
    const emptyFacts: FactBundle = { entries: new Map() };
    const produced = unwrap(await provider.materialize(emptyFacts, EVE_TARGET_ID));

    // Validate the entire batch before performing the first write. The target's own
    // manifest determines the allowed paths, independently of the generator.
    const allowed = new Set(declareEveManifest(tctx).artifacts.map((item) => item.path));
    const seen = new Set<string>();
    const batch = produced.map((artifact) => {
      const prefix = projectDir + "/";
      const path = artifact.path.startsWith(prefix) ? artifact.path.slice(prefix.length) : artifact.path;
      const key = path.toLowerCase();
      if (!allowed.has(path) || seen.has(key) || /[\\:\x00-\x1f]/.test(path) ||
          key.split("/").some(part => !part || part === ".ever" || /[. ]$/.test(part))) {
        throw new Error("Unsafe or undeclared service artifact.");
      }
      seen.add(key);
      return { ...artifact, path: prefix + path };
    });
    const write = this.deps.writeArtifact ?? (await defaultWriteArtifact());
    for (const artifact of batch) await write(artifact);
  }

  /** Resolve the running client or fail LOUD (request before boot is a misconfiguration, not a fake). */
  private requireClient(): EveClientApi {
    if (this.client === undefined) {
      throw new Error(
        "@ever-zero/plugin-runtime-eve: the Eve runtime has not booted — call boot() before issuing a " +
          "request (the running eve/client is resolved once at boot; §75.3).",
      );
    }
    return this.client;
  }

  private readonly opened = new WeakMap<Session, { handle: EveSession; client: EveClientApi }>();

  /** Read an approved data kind from a caller-bound session. No broad service credential fallback. */
  applicationData(session: Session, policy: ApplicationDataPolicy, signal?: AbortSignal): ApplicationDataReader {
    const opened = this.opened.get(session);
    if (!opened?.handle.owner || !opened.handle.dataItems) throw new Error("Caller-bound session required");
    return serviceDataReader(opened.handle, policy,
      () => this.client === opened.client && this.opened.get(session) === opened, signal);
  }

  private toSession(handle: EveSession): Session {
    const client = this.requireClient();
    const check = () => {
      if (this.requireClient() !== client || !this.opened.has(session)) {
        throw new Error("Session is no longer open on this runtime.");
      }
      return client;
    };
    const controls = handle.controls;
    const session: Session = {
      id: handle.id,
      durable: true,
      facet: createEveRequestFacet(check, handle),
      ...(controls ? { conversation: {
        ...(controls.behavior && { behavior: controls.behavior }),
        ...(controls.withdraw && { withdraw: async (id: string) => { check(); await controls.withdraw!(id); } }),
        send: async (...args) => { check(); return controls.send(...args); },
        respond: async (...args) => { check(); return controls.respond(...args); },
        cancel: async (...args) => { check(); return controls.cancel(...args); },
        ...(controls.attachments && { attachments: {
          mediaTypes: controls.attachments.mediaTypes,
          send: async (...args) => { check(); return controls.attachments!.send(...args); },
        } }),
        ...(controls.inspect && { inspect: async (signal?: AbortSignal) => {
          check();
          const view = await controls.inspect!(signal);
          check();
          return view;
        } }),
        ...(controls.progress && { progress: async (...args) => {
          check();
          const progress = await controls.progress!(...args);
          check();
          return progress;
        } }),
        ...(controls.recover && { recover: async (id: string, signal?: AbortSignal) => {
          check();
          return controls.recover!(id, signal);
        } }),
        ...(controls.compact && { compact: async () => { check(); await controls.compact!(); } }),
        ...(controls.clear && { clear: async () => { check(); await controls.clear!(); } }),
        ...(controls.prewarm && { prewarm: async () => { check(); await controls.prewarm!(); } }),
      } } : {}),
    };
    this.opened.set(session, { handle, client });
    return session;
  }
}

/**
 * The factory the plugin registers behind `AgentRuntimeRef` (FR-001). Resolves the run mode once.
 * Returns the CONCRETE {@link EveRuntimeProvider} (a superset of the contract `EveRuntime`) so callers
 * also reach the additive {@link EveRuntimeProvider.reloadDirective} (CL-6) — additive, no narrowing.
 */
export function createEveRuntime(ctx: RuntimeCtx, callerAuth?: EveCallerAuth): EveRuntimeProvider {
  return new EveRuntimeProvider(ctx, callerAuth);
}
