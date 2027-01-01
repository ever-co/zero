/**
 * @ever-zero/plugin-runtime-eve · service/supervise.ts — subprocess mode: supervise a child Eve (043).
 *
 * Role: the DEFAULT (subprocess) run topology. It runs `eve build` then `eve start` (dev: `eve dev`)
 *   through an INJECTED `spawn` (testable creds-free), gates "ready" on the real `/eve/v1` health
 *   (health.ts), and on teardown REAPS the child idempotently (no orphan). A service that never
 *   becomes healthy fails LOUD with the run mode + the spawn target (NFR-008). This is the ONLY place
 *   that touches child processes + the filesystem (least-privilege manifest).
 *
 * FR/CON: FR-006/FR-010 (supervise `eve build`+`eve start`; gate on real health), NFR-008 (idempotent
 *   teardown; fail loud on never-healthy), Constitution P9 (least-privilege; secrets by name into the
 *   child env, never logged/inlined). CL-1 (run-mode default), CL-6 (reload strategy) noted below.
 *
 * THIS UNIT (U4 — service): T024 lands the supervisor. `eve build` runs to completion, then `eve start`
 *   (or `eve dev` watch) is spawned long-lived; readiness is gated on `waitForHealthy` (health.ts);
 *   `stop()` reaps ONLY the long-lived child we spawned, idempotently. On never-healthy / build-crash
 *   we fail loud (mode + spawn target) AND reap any child we spawned (no orphan).
 *
 * TODO(CL-6, docs/specs/043-plugin-runtime-eve/research.md, reload strategy): reload-on-regenerate —
 *   `eve dev` watch in development (the `dev` flag here selects the watch variant) vs a clean child
 *   restart in `subprocess`, vs `redeploy-required` under attach/remote; the per-mode reload directive
 *   is reported by `EveRuntimeProvider.reloadDirective()` (runtime.ts, landed T034). Revisit if Eve
 *   gains an in-place hot-reload signal that avoids the restart.
 */

import type { EveConfig } from "../config.js";
import type { EveServiceSupervisor } from "../contract.js";
import { MODEL_KEY_SECRET, ROUTE_AUTH_SECRET } from "../needs.js";
import type { EveClientApi, EveClientOptions } from "./eve-client.js";
import { waitForHealthy } from "./health.js";

/** The minimal child-process handle the supervisor drives (the injectable surface tests fake). */
export interface SpawnedChild {
  /** The OS pid (diagnostics; reaping uses {@link kill}). */
  readonly pid?: number;
  /** Request termination of the child (idempotent on the supervisor side). */
  kill(signal?: NodeJS.Signals): boolean;
  /** Register an exit listener (the supervisor uses this to detect a never-healthy/crashed child). */
  on(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): void;
}

/** The injected `spawn` (defaults to `node:child_process` spawn in production; a fake in tests). */
export type InjectedSpawn = (
  command: string,
  args: readonly string[],
  options: { readonly cwd?: string; readonly env?: Readonly<Record<string, string>> },
) => SpawnedChild;

/** Bounded readiness budget for the supervised `/eve/v1` (overridable in tests for speed). */
export interface SuperviseReadinessOptions {
  /** Max health attempts before failing loud (default lands in {@link waitForHealthy}). */
  readonly maxAttempts?: number;
  /** Delay between health attempts in ms (default lands in {@link waitForHealthy}). */
  readonly intervalMs?: number;
}

/** Options for {@link createSupervisedService}. */
export interface SuperviseOptions {
  /** The parsed `runtime.eve` config (run mode subprocess; sandbox; codegen dir). */
  readonly config: EveConfig;
  /** Where the materialized `agent/` tree lives (the build-cache dir = `codegen.outDir`). */
  readonly projectDir: string;
  /** The injected `spawn` (a fake in creds-free tests). */
  readonly spawn: InjectedSpawn;
  /** Construct the `eve/client` for the local origin (a fake in creds-free tests). */
  readonly makeClient: (options: EveClientOptions) => Promise<EveClientApi> | EveClientApi;
  /** By-NAME secret accessor (model cred, route bearer) forwarded into the child env (P9). */
  readonly resolveSecret: (name: string) => string | undefined;
  /** Whether to run `eve dev` (watch) instead of `eve build`+`eve start` (development; CL-1/CL-6). */
  readonly dev?: boolean;
  /** The `eve` CLI binary name (default `eve`; overridable for a pinned/vendored path). */
  readonly eveBin?: string;
  /** The local `/eve/v1` origin to bind + probe (default {@link DEFAULT_LOCAL_BASE_URL}). */
  readonly baseUrl?: string;
  /** A real launcher checks for a port already occupied by another process. */
  readonly checkPort?: boolean;
  /** Override the readiness budget (tests use a tiny budget to fail fast). */
  readonly readiness?: SuperviseReadinessOptions;
}

/** The default local `/eve/v1` origin a supervised child binds + the probe targets. */
export const DEFAULT_LOCAL_BASE_URL = "http://127.0.0.1:43117/eve/v1";

/** Run a child to completion, resolving on exit 0 and rejecting on any non-zero/signal exit. */
function runToCompletion(
  spawn: InjectedSpawn,
  bin: string,
  args: readonly string[],
  options: { readonly cwd?: string; readonly env?: Readonly<Record<string, string>> },
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(bin, args, options);
    child.on("exit", (code, signal) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(
        new Error(
          `@ever-zero/plugin-runtime-eve: subprocess run mode — \`${bin} ${args.join(" ")}\` exited ` +
            `with ${code === null ? `signal ${signal}` : `code ${code}`} (the Eve build/step failed).`,
        ),
      );
    });
  });
}

/**
 * Create the subprocess {@link EveServiceSupervisor}: spawn `eve build`+`eve start`, gate ready on the
 * real `/eve/v1` health, and reap the child idempotently on `stop()`. Secrets are forwarded into the
 * child env BY NAME (P9). On never-healthy / build-crash it fails LOUD (mode + spawn target) and reaps
 * any child it spawned (no orphan).
 */
export function createSupervisedService(options: SuperviseOptions): EveServiceSupervisor {
  const { config, projectDir, spawn, makeClient, resolveSecret } = options;
  const eveBin = options.eveBin ?? "eve";
  const baseUrl = options.baseUrl ?? (config.localPort === undefined
    ? DEFAULT_LOCAL_BASE_URL : "http://127.0.0.1:" + config.localPort + "/eve/v1");

  let longLived: SpawnedChild | undefined;
  let reaped = false;

  /** Pass only the process settings needed by the CLI and the two named service credentials. */
  function childEnv(): Record<string, string> {
    const env: Record<string, string> = {};
    // Do not hand unrelated credentials or NODE_OPTIONS to a child.
    for (const key of ["PATH", "SystemRoot", "TEMP", "TMP", "TMPDIR", "LANG", "PATHEXT"]) {
      const value = process.env[key];
      if (value) env[key] = value;
    }
    const target = new URL(baseUrl);
    env.PORT = target.port || "43117";
    env.HOST = "127.0.0.1";
    const modelKey = resolveSecret(MODEL_KEY_SECRET);
    if (modelKey !== undefined) env[MODEL_KEY_SECRET] = modelKey;
    const routeToken = resolveSecret(ROUTE_AUTH_SECRET);
    if (routeToken !== undefined) env[ROUTE_AUTH_SECRET] = routeToken;
    return env;
  }

  /** Idempotently reap the long-lived child (no orphan; safe to call repeatedly). */
  function reap(): void {
    if (reaped) return;
    reaped = true;
    if (longLived !== undefined) {
      try {
        longLived.kill("SIGTERM");
      } catch {
        // Best-effort reap — a child that already exited throws; that is fine (no orphan remains).
      }
    }
  }

  return {
    get baseUrl(): string {
      return baseUrl;
    },

    async startOrAttach(): Promise<void> {
      const env = childEnv();
      const spawnOpts = { cwd: projectDir, env };

      // Avoid probing an unrelated service when the requested address is already occupied.
      // This checks availability immediately before start. It cannot reserve the port for the child.
      const check = async () => {
        const { createServer } = await import("node:net");
        const server = createServer();
        await new Promise<void>((resolve, reject) => {
          server.once("error", reject);
          server.listen({ host: "127.0.0.1", port: Number(env.PORT), exclusive: true }, () => {
            server.close(error => error ? reject(error) : resolve());
          });
        });
      };
      const listen = ["--host", "127.0.0.1", "--port", env.PORT!];
      if (options.dev === true) {
        // Development: a single long-lived `eve dev` watch (build+serve+reload in one).
        if (options.checkPort) await check();
        longLived = spawn(eveBin, ["dev", ...listen], spawnOpts);
      } else {
        // Production: `eve build` to completion, THEN a long-lived `eve start`.
        try {
          await runToCompletion(spawn, eveBin, ["build"], spawnOpts);
        } catch (err) {
          reap();
          throw err;
        }
        if (options.checkPort) await check();
        longLived = spawn(eveBin, ["start", ...listen], spawnOpts);
      }

      // Fail loud if the long-lived child crashes before/while we wait for health.
      let exited: { code: number | null; signal: NodeJS.Signals | null } | undefined;
      longLived.on("exit", (code, signal) => {
        if (!reaped) exited = { code, signal };
      });

      const client = await Promise.resolve()
        .then(() => makeClient({ baseUrl, authHeaders: this.authHeaders() }))
        .catch((error: unknown) => { reap(); throw error; });
      const readiness = await waitForHealthy(client, {
        baseUrl,
        ...(options.readiness?.maxAttempts === undefined
          ? {}
          : { maxAttempts: options.readiness.maxAttempts }),
        ...(options.readiness?.intervalMs === undefined
          ? {}
          : { intervalMs: options.readiness.intervalMs }),
      });

      if (readiness.state !== "ready" || exited !== undefined) {
        reap();
        const spawnTarget = `${eveBin} ${options.dev === true ? "dev" : "start"}`;
        const crashed =
          exited === undefined
            ? ""
            : ` (the child exited with ${
                exited.code === null ? `signal ${exited.signal}` : `code ${exited.code}`
              })`;
        throw new Error(
          `@ever-zero/plugin-runtime-eve: subprocess run mode — the supervised Eve service never became ` +
            `healthy at ${baseUrl}${crashed}; spawn target \`${spawnTarget}\` (cwd ${projectDir}). ` +
            `Reason: ${readiness.state === "ready" ? "exited" : readiness.reason}.`,
        );
      }
    },

    authHeaders(): Record<string, string> {
      const token = resolveSecret(ROUTE_AUTH_SECRET);
      return token === undefined ? {} : { Authorization: `Bearer ${token}` };
    },

    async stop(): Promise<void> {
      reap();
    },
  };
}
