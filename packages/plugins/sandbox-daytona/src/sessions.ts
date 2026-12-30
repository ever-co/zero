/** 072 FR-007..009. Persistent file workspaces. No model or shell capability. */
import { randomUUID } from "node:crypto";
import { Daytona, DaytonaNotFoundError, SandboxClass, SandboxState, type Sandbox } from "@daytonaio/sdk";
import type { HostedOptions } from "@ever-zero/sandbox-hosted";
import {
  sandboxSessions, sessionCredential, SessionFailure,
  type Placement, type PlacementJournal, type SandboxSessions, type SessionDriver,
} from "@ever-zero/sandbox-hosted/sessions";
import { workspace } from "./workspace.js";

export interface DaytonaSessionsOptions extends Pick<HostedOptions, "env" | "secrets"> {
  /** Stable local binding to a dedicated organization. Change it when changing organizations. */
  readonly account: string;
  readonly organizationId: string;
  /** Reviewed CPU-only Linux image with a writable /workspace directory. */
  readonly baseTemplate: string;
  readonly idleMinutes?: number;
  /** Wall-clock lifetime, including stopped time. */
  readonly lifetimeMinutes?: number;
  readonly deadlineMs?: number;
}

type Machine = Placement & { machine: string };

function identifier(value: string) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(value)) throw new SessionFailure("invalid");
  return value;
}

function driver(options: DaytonaSessionsOptions): SessionDriver {
  const { account, organizationId, baseTemplate, idleMinutes = 5, lifetimeMinutes = 120 } = options;
  identifier(organizationId);
  identifier(baseTemplate);
  if (typeof account !== "string" || !/^[a-z][a-z0-9_-]{0,53}$/.test(account) ||
      !Number.isInteger(idleMinutes) || idleMinutes < 1 || idleMinutes > 60 ||
      !Number.isInteger(lifetimeMinutes) || lifetimeMinutes <= idleMinutes || lifetimeMinutes > 1440)
    throw new SessionFailure("invalid");
  const backend = "daytona-" + account;
  const name = (target: Placement) => "zero-" + target.generation;

  async function access(signal: AbortSignal) {
    if (await sessionCredential(options, "DAYTONA_STRICT_NETWORK") !== "true") throw new SessionFailure("policy");
    const apiKey = await sessionCredential(options, "DAYTONA_API_KEY");
    signal.throwIfAborted();
    return new Daytona({
      apiKey, apiUrl: "https://app.daytona.io/api", requestTimeoutMs: 15_000, otelEnabled: false,
    });
  }

  function verify(box: Sandbox, target: Placement, lifetime = lifetimeMinutes, idle = idleMinutes) {
    const created = Date.parse(box.createdAt ?? "");
    const expiry = Date.parse(box.autoDestroyAt ?? "");
    const now = Date.now();
    if (box.organizationId !== organizationId || box.name !== name(target) ||
        box.labels?.zero_slot !== target.slot || box.labels.zero_generation !== target.generation ||
        box.labels.zero_backend !== backend || box.snapshot !== (target.template ?? baseTemplate) ||
        (target.machine !== undefined && box.id !== target.machine) ||
        box.public !== false || box.networkBlockAll !== true || box.domainAllowList || box.networkAllowList ||
        box.outboundProxyUrl || box.linkedSandboxId || box.volumes?.length || box.gpu !== 0 ||
        box.kvm || box.spot || box.degraded ||
        (box.sandboxClass !== SandboxClass.CONTAINER && box.sandboxClass !== SandboxClass.LINUX_VM) ||
        box.autoStopInterval !== idle || box.autoPauseInterval || box.autoDeleteInterval !== -1 ||
        !Number.isFinite(created) || !Number.isFinite(expiry) || created > now + 60_000 ||
        expiry <= created || expiry - created > lifetime * 60_000 + 1000)
      throw new SessionFailure("policy");
    identifier(box.id);
    // Expiry alone cannot prove that the control plane reclaimed the machine.
    if (expiry <= now) throw new SessionFailure("uncertain");
  }

  async function create(client: Daytona, target: Placement, build = false) {
    const lifetime = build ? 5 : lifetimeMinutes;
    const idle = build ? 2 : idleMinutes;
    const box = await client.create({
      name: name(target), snapshot: identifier(target.template ?? baseTemplate),
      labels: { zero_slot: target.slot, zero_generation: target.generation, zero_backend: backend },
      public: false, networkBlockAll: true, ephemeral: false, autoDeleteInterval: -1,
      autoStopInterval: idle, ttlMinutes: lifetime,
    }, { timeout: 25 });
    verify(box, target, lifetime, idle);
    if (box.state !== SandboxState.STARTED) throw new SessionFailure("uncertain");
    return box;
  }

  async function lookup(client: Daytona, target: Placement, signal: AbortSignal) {
    signal.throwIfAborted();
    let box: Sandbox;
    try { box = await client.get(target.machine ? identifier(target.machine) : name(target)); }
    catch (error) {
      // Only a missing pinned ID proves loss. An unanswered create has no such proof.
      if (error instanceof DaytonaNotFoundError && target.machine) throw new SessionFailure("gone");
      if (error instanceof DaytonaNotFoundError) throw new SessionFailure("uncertain");
      throw error;
    }
    signal.throwIfAborted();
    verify(box, target);
    return box;
  }

  async function stop(target: Machine, signal: AbortSignal) {
    await using client = await access(signal);
    const box = await lookup(client, target, signal);
    if (box.state === SandboxState.STOPPED || box.state === SandboxState.ARCHIVED) return;
    if (box.state !== SandboxState.STARTED) throw new SessionFailure("uncertain");
    await box.stop(20);
  }

  return {
    backend, network: "deny-all",
    async prepare(seed, signal) {
      await using client = await access(signal);
      const target = { slot: "build", generation: randomUUID(), backend };
      const box = await create(client, target, true);
      const files = workspace(box, async () => {}, signal);
      let stopRequested = false;
      try {
        signal.throwIfAborted();
        await seed(files);
        await files.close();
        signal.throwIfAborted();
        const template = "zero-build-" + randomUUID();
        // The SDK requires a stopped Linux VM for filesystem-only snapshots.
        if (box.sandboxClass === SandboxClass.LINUX_VM) {
          stopRequested = true;
          await box.stop(15);
          signal.throwIfAborted();
        }
        await box.createSnapshot(template, 30, false);
        return template;
      } finally {
        await files.close();
        if (!stopRequested) await box.stop(10);
      }
    },
    async create(target, signal) {
      await using client = await access(signal);
      return (await create(client, target)).id;
    },
    async locate(target, signal) {
      await using client = await access(signal);
      return (await lookup(client, target, signal)).id;
    },
    async attach(target, signal) {
      const client = await access(signal);
      try {
        let box = await lookup(client, target, signal);
        if (box.state === SandboxState.STOPPED || box.state === SandboxState.ARCHIVED) {
          await box.start(20);
          box = await lookup(client, target, signal);
        }
        if (box.state !== SandboxState.STARTED) throw new SessionFailure("uncertain");
        return workspace(box, () => client[Symbol.asyncDispose]());
      } catch (error) {
        await client[Symbol.asyncDispose]();
        throw error;
      }
    },
    pause: stop,
    // Stop immediately. Leave physical reclamation to the verified hard lifetime.
    end: stop,
  };
}

export function createDaytonaSessions(journal: PlacementJournal, options: DaytonaSessionsOptions): SandboxSessions {
  const host = sandboxSessions(journal, driver(options), options.deadlineMs ?? 90_000);
  const initial = options.baseTemplate;
  return {
    ...host,
    async open(owner, request, signal) {
      // Store the chosen default in the claim. A new deployment may use a
      // different default while earlier workspaces still need to resume.
      const pinned = request.kind === "start"
        ? { kind: "start" as const, template: identifier(request.template ?? initial) }
        : request;
      return host.open(owner, pinned, signal);
    },
  };
}
