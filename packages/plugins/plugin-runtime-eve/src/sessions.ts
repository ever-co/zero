/** 072 FR-004. Optional service project entry. Install the two peers only on this host. */
import { setTimeout as sleep } from "node:timers/promises";
import {
  defineSandboxProvider, SandboxSessionGoneError, type SandboxConnection,
  type SandboxProviderImplementation, type SandboxSessionContext,
} from "eve/sandbox/provider";
import {
  SessionFailure, type SandboxOwner, type SandboxSessions, type WorkspaceConnection,
} from "@ever-zero/sandbox-hosted/sessions";

type Offline = { readonly networkPolicy: "deny-all" };
type Artifact = { template: string | null };
type State = { generation: string };
type Implementation = SandboxProviderImplementation<Offline, Artifact, State, object>;

export interface SessionHost {
  readonly sessions: SandboxSessions;
  /** Resolve the owning scope from trusted installation and session records, including cleanup callbacks. */
  readonly authorize: (context: SandboxSessionContext) =>
    Omit<SandboxOwner, "session"> | Promise<Omit<SandboxOwner, "session">>;
  /** Enable only when the driver has a finite retention policy for abandoned tool sessions. */
  readonly toolSessions?: true;
}

function adapt(client: WorkspaceConnection, suspend: () => Promise<void>): SandboxConnection {
  return {
    workspaceRoot: client.workspaceRoot,
    readFile: input => client.readFile(input),
    writeFiles: input => client.writeFiles(input),
    removePath: input => client.removePath(input),
    spawn: input => client.spawn(input),
    close: () => client.close(),
    async stop() {
      try { await client.close(); }
      finally { await suspend(); }
    },
  };
}

function saved(value: State) {
  if (!value || typeof value.generation !== "string" || Object.keys(value).length !== 1)
    throw new SessionFailure("invalid");
  return value.generation;
}

// Keyed calls and shared children can start concurrently in different workers.
// Wait for the owner's reservation, never issue a speculative second create.
async function startOwner(sessions: SandboxSessions, owner: SandboxOwner, template: string | null) {
  const until = performance.now() + 30_000;
  let retryLoss = true;
  let delay = 20;
  for (;;) {
    try {
      return await sessions.open(owner, { kind: "start", template: template ?? undefined });
    } catch (error) {
      if (!(error instanceof SessionFailure) || performance.now() >= until) throw error;
      if (error.code === "gone" && retryLoss) {
        retryLoss = false;
        continue;
      }
      if (error.code !== "busy") throw error;
      await sleep(delay);
      delay = Math.min(delay * 2, 500);
    }
  }
}

export function sessionLifecycle({ sessions, authorize, toolSessions }: SessionHost): Implementation {
  async function resolve(ctx: SandboxSessionContext) {
    if (ctx.kind === "tool-session" && toolSessions !== true) throw new SessionFailure("policy");
    const session = ctx.session.id;
    const { installation, tenant, principal } = await authorize(ctx);
    return { installation, tenant, principal, session };
  }
  return {
    ...(toolSessions === true && { toolSessions: true }),
    async prepare(ctx) {
      if (ctx.isEmpty) return { template: null };
      const template = await sessions.prepare(client => ctx.populate(adapt(client, async () => {})));
      return { template };
    },
    async start(ctx, options, artifact) {
      if (options?.networkPolicy !== "deny-all") throw new SessionFailure("policy");
      const owner = await resolve(ctx);
      const { connection, generation } = await startOwner(sessions, owner, artifact.template);
      return {
        connection: adapt(connection, () => sessions.idle(owner, generation)),
        state: { generation },
      };
    },
    async resume(ctx, _artifact, state) {
      const owner = await resolve(ctx);
      const generation = saved(state);
      try {
        const { connection } = await sessions.open(owner, { kind: "resume", generation });
        return adapt(connection, () => sessions.idle(owner, generation));
      } catch (error) {
        if (error instanceof SessionFailure && error.code === "gone")
          throw new SandboxSessionGoneError("The session workspace has expired.");
        throw error;
      }
    },
    async onSessionIdle(ctx, state, { signal }) {
      await sessions.idle(await resolve(ctx), state === null ? undefined : saved(state), signal);
    },
    async onSessionEnd(ctx, state, { signal }) {
      await sessions.end(await resolve(ctx), state === null ? undefined : saved(state), signal);
    },
  };
}

/** Return a service environment for bindServiceSandbox's custom backend. */
export function sessionEnvironment(host: SessionHost, idleTimeoutMs = 300_000) {
  if (!/^[a-z][a-z0-9_-]{0,62}$/.test(host.sessions.backend) ||
      !Number.isSafeInteger(idleTimeoutMs) || idleTimeoutMs < 0 || idleTimeoutMs > 3_600_000)
    throw new SessionFailure("invalid");
  return defineSandboxProvider<SessionHost, Offline, Artifact, State, object>({
    name: "zero-" + host.sessions.backend, stateProtocolVersion: 1, environment: sessionLifecycle,
  }).environment({ ...host, idleTimeoutMs });
}
