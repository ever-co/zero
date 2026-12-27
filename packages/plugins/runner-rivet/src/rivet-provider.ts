/**
 * The Rivet DurableExecutionProvider — the actor→job mapping (055, contracts/runner-rivet.ts).
 * @ever-zero/plugin-runner-rivet · packages/plugins/runner-rivet/src/rivet-provider.ts
 *
 * Feature 055-durable-execution-providers. FR-007 (the Rivet opt-in provider), FR-008 (Rivet is
 * named ONLY inside this scoped integration package), FR-011, NFR-004..NFR-006. Constitution P6
 * (the adapted channel never executes bytes; output stays `Untrusted` until §58), P8/P9 (opt-in,
 * least privilege, secrets BY NAME).
 *
 * ACTOR → DURABLE-JOB MAPPING (FR-007, R4):
 *   - `start(spec)` → `actors.getOrCreate(jobId)` + `connect()` — a durable, workflow/queue-backed
 *                     actor keyed by the job id; the actor body runs the job (the `0` agent loop +
 *                     PTY for `kind:'console'`, the re-bake for `kind:'rebake'`).
 *   - `status(id)`  → the actor/workflow `state()` → `DurableJobState` + readiness.
 *   - `attach(id)`  → the actor's WebSocket event stream, adapted via `adaptRivetConnectionToChannel`
 *                     — a byte/event pipe, NOT a raw relay URL.
 *   - `end(id, r)`  → `terminate(reason)` — complete the actor + its workflow. Idempotent.
 *
 * PROVISIONING (R2/R5, NFR-006): the ONLY secret is `RIVET_TOKEN` (the bearer credential),
 * resolved BY NAME lazily at first use — a blank/whitespace token is ABSENT and every operation
 * fails with the typed `DurableNotProvisionedError` (never an empty credential on the wire). The
 * ENDPOINT is NON-SECRET config: the `ever.yml` `runners.rivet.endpoint` option / manifest `net`
 * host (a missing endpoint is a non-secret CONFIG error, distinct from an absent secret). The SDK
 * surface is STRUCTURAL + lazily loaded, so absent-SDK ⇒ the same typed not-provisioned state.
 */

import {
  assertSupportedDurableKind,
  DurableNotProvisionedError,
  type DurableChannel,
  type DurableEndedReason,
  type DurableExecutionProvider,
  type DurableJobHandle,
  type DurableJobKind,
  type DurableJobSpec,
  type DurableJobState,
} from "@ever-zero/core";
import { adaptRivetConnectionToChannel } from "./rivet-channel.js";
import {
  lazyRivetSurfaceLoader,
  type RivetActorHandle,
  type RivetActorSurface,
  type RivetSurfaceLoader,
} from "./rivet-surface.js";

/** The Rivet runner token — the `ever.yml` `runner: rivet` selection value (R1). */
export const RIVET_RUNNER = "rivet" as const;

/** The by-NAME bearer-credential env key (R2 — the ONLY secret; never a value in config). */
export const RIVET_TOKEN_NAME = "RIVET_TOKEN";

/** The job kinds Rivet's actor model hosts — all of them (FR-002; the manifest mirrors this). */
export const RIVET_DURABLE_KINDS: readonly DurableJobKind[] = ["console", "rebake", "task"];

/** Options for {@link createRivetDurableProvider} (the plugin factory threads config here). */
export interface RivetDurableProviderOptions {
  /**
   * The NON-SECRET Rivet endpoint — the `ever.yml` `runners.rivet.endpoint` option / the manifest
   * `net` host (R2). NOT a secret: a manifest read without execution can carry it statically.
   */
  readonly endpoint?: string;
  /** The env map `RIVET_TOKEN` is read from BY NAME (default `process.env`; tests inject). */
  readonly env?: Record<string, string | undefined>;
  /** The SDK surface loader (default: lazy `rivetkit` import; tests inject a fake surface). */
  readonly surface?: RivetSurfaceLoader;
}

/** The Rivet implementation of the seam (contracts `RivetDurableExecutionProvider`). */
export interface RivetDurableExecutionProvider extends DurableExecutionProvider {
  readonly runner: typeof RIVET_RUNNER;
}

/** Map an actor/workflow run status string onto the seam's `DurableJobState` (→ `status`). */
export function durableStateOfRivetStatus(status: string | undefined): DurableJobState {
  switch ((status ?? "").toLowerCase()) {
    case "starting":
    case "pending":
    case "queued":
      return "starting";
    case "ended":
    case "completed":
    case "stopped":
    case "destroyed":
    case "failed":
      return "ended";
    default:
      // Rivet reports a live actor as running/active; an unknown live status stays `running`
      // rather than inventing a terminal state (NFR-007 — never end a job the backend didn't end).
      return "running";
  }
}

/**
 * Build the Rivet provider (FR-007). LAZY provisioning: the token is read (BY NAME) and the SDK
 * loaded when the FIRST operation runs, so constructing the provider creds-free never throws; the
 * typed not-provisioned error surfaces on use, exactly when it is actionable (R5).
 */
export function createRivetDurableProvider(
  opts: RivetDurableProviderOptions = {},
): RivetDurableExecutionProvider {
  const env = opts.env ?? process.env;
  const load = opts.surface ?? lazyRivetSurfaceLoader;
  const actors = new Map<string, RivetActorHandle>();
  let surface: RivetActorSurface | undefined;
  let seq = 0;

  async function provisioned(): Promise<RivetActorSurface> {
    if (surface !== undefined) return surface;
    const endpoint = opts.endpoint;
    if (typeof endpoint !== "string" || endpoint.trim().length === 0) {
      // A missing endpoint is a NON-SECRET config error, distinct from an absent secret (R5).
      throw new DurableNotProvisionedError(
        RIVET_RUNNER,
        "no endpoint configured — set the non-secret `runners.rivet.endpoint` option in ever.yml (NOT a secret)",
      );
    }
    const token = env[RIVET_TOKEN_NAME];
    if (typeof token !== "string" || token.trim().length === 0) {
      // Blank/whitespace ⇒ ABSENT — never an empty credential on the wire (NFR-006, R5).
      throw new DurableNotProvisionedError(
        RIVET_RUNNER,
        `the ${RIVET_TOKEN_NAME} secret is absent — set it BY NAME in the environment / secrets provider`,
      );
    }
    const loaded = await load(endpoint.trim(), token.trim());
    if (loaded === undefined) {
      throw new DurableNotProvisionedError(
        RIVET_RUNNER,
        "the RivetKit SDK is not installed — `0 add plugin-runner-rivet` installs it alongside this plugin",
      );
    }
    surface = loaded;
    return surface;
  }

  async function mustActor(id: string): Promise<RivetActorHandle> {
    const known = actors.get(id);
    if (known !== undefined) return known;
    // Re-attach path: the actor is durable server-side; get-or-create by the SAME key re-binds it.
    const actor = await (await provisioned()).getOrCreate(id);
    actors.set(id, actor);
    return actor;
  }

  async function handleOf(id: string, actor: RivetActorHandle): Promise<DurableJobHandle> {
    const state = durableStateOfRivetStatus((await actor.state()).status);
    return {
      id,
      runner: RIVET_RUNNER,
      ready: state === "running",
      state,
      ...(state === "ended" ? { endedReason: "closed" as DurableEndedReason } : {}),
    };
  }

  return {
    runner: RIVET_RUNNER,
    kinds: RIVET_DURABLE_KINDS,
    async start(spec: DurableJobSpec): Promise<DurableJobHandle> {
      assertSupportedDurableKind({ runner: RIVET_RUNNER, kinds: RIVET_DURABLE_KINDS }, spec.kind);
      const id = `${spec.ref}-r${++seq}`;
      // start → getOrCreate (+ an eager connect below in attach); the spec rides as actor input —
      // content-free addresses only (I4): kind + ref + payload + the by-reference dataRepo.
      const actor = await (await provisioned()).getOrCreate(id, {
        kind: spec.kind,
        ref: spec.ref,
        ...(spec.payload !== undefined ? { payload: spec.payload } : {}),
        ...(spec.dataRepo !== undefined ? { dataRepo: spec.dataRepo } : {}),
      });
      actors.set(id, actor);
      return handleOf(id, actor);
    },
    async status(id: string): Promise<DurableJobHandle> {
      return handleOf(id, await mustActor(id));
    },
    async attach(id: string): Promise<DurableChannel> {
      // attach → the actor's WS event stream, adapted to the transport-agnostic channel (R4).
      const conn = await (await mustActor(id)).connect();
      return adaptRivetConnectionToChannel(id, conn);
    },
    async end(id: string, reason: DurableEndedReason): Promise<void> {
      await (await mustActor(id)).terminate(reason);
      actors.delete(id);
    },
  };
}
