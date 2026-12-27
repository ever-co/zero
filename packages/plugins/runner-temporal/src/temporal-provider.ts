/**
 * The Temporal DurableExecutionProvider — the workflow→job mapping (055, contracts/runner-temporal.ts).
 * @ever-zero/plugin-runner-temporal · packages/plugins/runner-temporal/src/temporal-provider.ts
 *
 * Feature 055-durable-execution-providers. FR-007a (the SHIPPED Temporal opt-in provider, parallel
 * to the sibling runner plugin), FR-008 (Temporal is named ONLY inside this scoped integration
 * package), FR-011, NFR-004..NFR-006. Constitution P6/P8/P9.
 *
 * WORKFLOW → DURABLE-JOB MAPPING (FR-007a, T4):
 *   - `start(spec)` → `client.workflow.start(jobWorkflow, { taskQueue, workflowId, args:[spec] })`
 *                     — a long-running Workflow orchestrating a HEARTBEATING Activity that hosts
 *                     the actual process (the `0` agent loop + PTY for `kind:'console'`, the
 *                     re-bake for `kind:'rebake'`). The Worker hosting that code is the
 *                     DEPLOYMENT's (spec Out of Scope) — this is the CLIENT-side provider.
 *   - `status(id)`  → `handle.describe()` → a `WorkflowExecutionStatus` name → `DurableJobState`.
 *   - `attach(id)`  → `adaptTemporalToChannel(id, handle, relayPublishUrl)` — the KEY NUANCE:
 *                     the byte transport binds to the HOST RELAY via the channel's optional
 *                     `publishUrl`; uplink stdin rides SIGNALS. Never a raw relay URL field.
 *   - `end(id, r)`  → `handle.terminate(reason)` (hard — `crashed`/`closed`) or `handle.cancel()`
 *                     (graceful — `completed`).
 *
 * PROVISIONING (T2/T5, NFR-006): the ONLY secret is the connection credential
 * (`TEMPORAL_API_KEY`, or the mTLS key NAMES for self-host-with-TLS), resolved BY NAME lazily —
 * a BLANK/whitespace credential is ABSENT (typed not-provisioned), never an empty credential on
 * the wire. A LOCAL no-TLS dev server needs NO credential (`allowInsecure: true` config) — but
 * Temporal stays OPT-IN (NFR-005; the creds-free in-process `process` runner is the default).
 * The address/namespace/taskQueue are NON-SECRET `runners.temporal.*` ever.yml config; missing
 * address is a non-secret CONFIG error, distinct from an absent secret.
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
import {
  adaptTemporalToChannel,
  endedReasonOfWorkflowStatus,
  type AdaptTemporalToChannelOptions,
} from "./temporal-channel.js";
import {
  lazyTemporalClientLoader,
  type TemporalClientLoader,
  type TemporalClientSurface,
  type TemporalWorkflowHandle,
} from "./temporal-surface.js";

/** The Temporal runner token — the `ever.yml` `runner: temporal` selection value (T1). */
export const TEMPORAL_RUNNER = "temporal" as const;

/** The by-NAME connection-credential env key (T2 — the ONLY secret; never a value in config). */
export const TEMPORAL_API_KEY_NAME = "TEMPORAL_API_KEY";

/** The Workflow type the provider starts — the durable job workflow the deployment's Worker hosts. */
export const TEMPORAL_JOB_WORKFLOW = "everDurableJob";

/** The job kinds Temporal's workflow model hosts — all of them (FR-002; the manifest mirrors this). */
export const TEMPORAL_DURABLE_KINDS: readonly DurableJobKind[] = ["console", "rebake", "task"];

/** Options for {@link createTemporalDurableProvider} (the plugin factory threads config here). */
export interface TemporalDurableProviderOptions {
  /** NON-SECRET server address (`host:port`) — the `runners.temporal.address` option / net host. */
  readonly address?: string;
  /** NON-SECRET namespace — the `runners.temporal.namespace` option (default `'default'`). */
  readonly namespace?: string;
  /** NON-SECRET task queue — the `runners.temporal.taskQueue` option (default `'ever-durable'`). */
  readonly taskQueue?: string;
  /**
   * The HOST relay publish endpoint the attach channel binds its byte transport to (the KEY
   * NUANCE — required to `attach`; the host wiring owns the relay itself).
   */
  readonly relayPublishUrl?: string;
  /**
   * NON-SECRET dev-server escape hatch: a local no-TLS dev server needs no credential. When
   * `true`, an absent credential is NOT a provisioning error (Temporal stays opt-in regardless).
   */
  readonly allowInsecure?: boolean;
  /** The env map the credential is read from BY NAME (default `process.env`; tests inject). */
  readonly env?: Record<string, string | undefined>;
  /** The SDK client loader (default: lazy `@temporalio/client` import; tests inject a fake). */
  readonly client?: TemporalClientLoader;
  /** Channel adaptation knobs (the describe-poll cadence) — tests/hosts. */
  readonly channel?: AdaptTemporalToChannelOptions;
}

/** The Temporal implementation of the seam (contracts `TemporalDurableExecutionProvider`). */
export interface TemporalDurableExecutionProvider extends DurableExecutionProvider {
  readonly runner: typeof TEMPORAL_RUNNER;
}

/** Map a `WorkflowExecutionStatus` name onto the seam's `DurableJobState` (→ `status`, T4). */
export function durableStateOfWorkflowStatus(status: string | undefined): DurableJobState {
  if (endedReasonOfWorkflowStatus(status) !== undefined) return "ended";
  switch ((status ?? "").toUpperCase()) {
    case "":
    case "UNSPECIFIED":
      return "starting";
    default:
      // RUNNING / CONTINUED_AS_NEW / any live status ⇒ running — a job never ends on an unknown
      // status (NFR-007: `ended` requires a REAL terminal state).
      return "running";
  }
}

/**
 * Build the Temporal provider (FR-007a). LAZY provisioning: the credential is read (BY NAME) and
 * the SDK loaded when the FIRST operation runs, so constructing the provider creds-free never
 * throws; the typed not-provisioned error surfaces on use, exactly when it is actionable (T5).
 */
export function createTemporalDurableProvider(
  opts: TemporalDurableProviderOptions = {},
): TemporalDurableExecutionProvider {
  const env = opts.env ?? process.env;
  const load = opts.client ?? lazyTemporalClientLoader;
  const namespace = opts.namespace ?? "default";
  const taskQueue = opts.taskQueue ?? "ever-durable";
  let client: TemporalClientSurface | undefined;
  const handles = new Map<string, TemporalWorkflowHandle>();
  let seq = 0;

  async function provisioned(): Promise<TemporalClientSurface> {
    if (client !== undefined) return client;
    const address = opts.address;
    if (typeof address !== "string" || address.trim().length === 0) {
      // Missing address is a NON-SECRET config error, distinct from an absent secret (T5).
      throw new DurableNotProvisionedError(
        TEMPORAL_RUNNER,
        "no server address configured — set the non-secret `runners.temporal.address` option in ever.yml (NOT a secret)",
      );
    }
    const raw = env[TEMPORAL_API_KEY_NAME];
    // Blank/whitespace ⇒ ABSENT (NFR-006, T5) — never an empty credential on the wire.
    const apiKey = typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : undefined;
    if (apiKey === undefined && opts.allowInsecure !== true) {
      throw new DurableNotProvisionedError(
        TEMPORAL_RUNNER,
        `the ${TEMPORAL_API_KEY_NAME} secret is absent — set it BY NAME (or set the non-secret ` +
          "`runners.temporal.allowInsecure: true` option for a local no-TLS dev server)",
      );
    }
    const loaded = await load({
      address: address.trim(),
      namespace,
      ...(apiKey !== undefined ? { apiKey } : {}),
    });
    if (loaded === undefined) {
      throw new DurableNotProvisionedError(
        TEMPORAL_RUNNER,
        "the workflow-client SDK is not installed — `0 add plugin-runner-temporal` installs it alongside this plugin",
      );
    }
    client = loaded;
    return client;
  }

  async function mustHandle(id: string): Promise<TemporalWorkflowHandle> {
    const known = handles.get(id);
    if (known !== undefined) return known;
    // Re-attach path: the Workflow Execution is durable server-side; getHandle re-binds by id.
    const handle = (await provisioned()).workflow.getHandle(id);
    handles.set(id, handle);
    return handle;
  }

  async function handleOf(id: string, handle: TemporalWorkflowHandle): Promise<DurableJobHandle> {
    const name = (await handle.describe()).status?.name;
    const state = durableStateOfWorkflowStatus(name);
    const endedReason = endedReasonOfWorkflowStatus(name);
    return {
      id,
      runner: TEMPORAL_RUNNER,
      ready: state === "running",
      state,
      ...(endedReason !== undefined ? { endedReason } : {}),
    };
  }

  return {
    runner: TEMPORAL_RUNNER,
    kinds: TEMPORAL_DURABLE_KINDS,
    async start(spec: DurableJobSpec): Promise<DurableJobHandle> {
      assertSupportedDurableKind({ runner: TEMPORAL_RUNNER, kinds: TEMPORAL_DURABLE_KINDS }, spec.kind);
      const workflowId = `${spec.ref}-t${++seq}`;
      // start → a long-running Workflow; the spec rides as the workflow arg — content-free
      // addresses only (I4): kind + ref + payload + the by-reference dataRepo.
      const handle = await (await provisioned()).workflow.start(TEMPORAL_JOB_WORKFLOW, {
        taskQueue,
        workflowId,
        args: [spec],
      });
      handles.set(workflowId, handle);
      return handleOf(workflowId, handle);
    },
    async status(id: string): Promise<DurableJobHandle> {
      // describe() → WorkflowExecutionStatus → DurableJobState (T4); a describe that reports a
      // live status keeps the job `running` across ANY request boundary (NFR-007).
      return handleOf(id, await mustHandle(id));
    },
    async attach(id: string): Promise<DurableChannel> {
      const relayPublishUrl = opts.relayPublishUrl;
      if (typeof relayPublishUrl !== "string" || relayPublishUrl.trim().length === 0) {
        // The byte transport HAS no other binding for a distributed Worker (the KEY NUANCE).
        throw new DurableNotProvisionedError(
          TEMPORAL_RUNNER,
          "no relay publish endpoint configured — the workflow engine is a lifecycle engine, not a " +
            "byte stream; set the host relay publish URL (the channel's optional publishUrl binding)",
        );
      }
      const handle = await mustHandle(id);
      return adaptTemporalToChannel(id, handle, relayPublishUrl.trim(), opts.channel ?? {});
    },
    async end(id: string, reason: DurableEndedReason): Promise<void> {
      const handle = await mustHandle(id);
      // Graceful completion cancels; a crash/close terminates hard (T4).
      if (reason === "completed") await handle.cancel();
      else await handle.terminate(reason);
      handles.delete(id);
    },
  };
}
