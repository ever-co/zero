/** 072 FR-003. Explicit trusted host entry. Separate from single-job gated execution. */
import { randomUUID } from "node:crypto";
import { ALL_TRAFFIC, Sandbox, SandboxNotFoundError, type SandboxInfo, type SandboxOpts } from "e2b";
import type { HostedOptions } from "@ever-zero/sandbox-hosted";
import {
  sandboxSessions, sessionCredential, SessionFailure, type Placement, type PlacementJournal,
  type SandboxSessions, type SessionDriver,
} from "@ever-zero/sandbox-hosted/sessions";
import { workspace, workspaceRoot } from "./workspace.js";

export interface E2BSessionsOptions extends Pick<HostedOptions, "env" | "secrets"> {
  /** Stable local key for this provider account. Rotate the key when switching accounts. */
  readonly account: string;
  readonly baseTemplate?: string;
  readonly timeoutMs?: number;
  readonly pausedRetentionMs?: number;
  readonly deadlineMs?: number;
}

const metadata = ({ slot, generation }: Placement) => ({ zero_slot: slot, zero_generation: generation });

function identifier(value: string) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,191}$/.test(value)) throw new SessionFailure("invalid");
  return value;
}

function ownership(info: SandboxInfo, target: Placement) {
  if ((target.machine !== undefined && info.sandboxId !== target.machine) ||
      info.metadata?.zero_slot !== target.slot || info.metadata?.zero_generation !== target.generation)
    throw new SessionFailure("policy");
}

function isolated(info: SandboxInfo, retention?: number) {
  const net = info.network;
  const policy = info.lifecycle;
  if (!net || net.allowPublicTraffic !== false || net.exposeLocalhostPorts !== false ||
      net.denyOut?.length !== 1 || net.denyOut[0] !== ALL_TRAFFIC || net.allowOut?.length ||
      net.dnsServers?.length || net.egressProxy || Object.keys(net.rules ?? {}).length ||
      info.volumeMounts?.length || policy?.autoResume !== false ||
      (retention === undefined ? policy.onTimeout !== "kill" :
        policy.onTimeout !== "pause" || policy.pausedRetentionMs !== retention))
    throw new SessionFailure("policy");
}

async function known<T>(call: () => Promise<T>) {
  try { return await call(); }
  catch (error) {
    if (error instanceof SandboxNotFoundError) throw new SessionFailure("gone");
    throw error;
  }
}

function driver(options: E2BSessionsOptions): SessionDriver {
  const { account, timeoutMs = 300_000, pausedRetentionMs = 86_400_000, baseTemplate } = options;
  if (typeof account !== "string" || !/^[a-z][a-z0-9_-]{0,57}$/.test(account) ||
      !Number.isInteger(timeoutMs) || timeoutMs < 60_000 || timeoutMs > 3_600_000 ||
      !Number.isInteger(pausedRetentionMs) || pausedRetentionMs % 1000 ||
      pausedRetentionMs < 60_000 || pausedRetentionMs > 604_800_000)
    throw new SessionFailure("invalid");
  if (baseTemplate !== undefined) identifier(baseTemplate);
  async function access(signal: AbortSignal) {
    const apiKey = await sessionCredential(options, "E2B_API_KEY");
    signal.throwIfAborted();
    return {
      apiKey, apiUrl: "https://api.e2b.app", domain: "e2b.app", sandboxUrl: "https://sandbox.e2b.app",
      debug: false, signal, requestTimeoutMs: 15_000, retries: 0,
    };
  }
  async function launch(template: string | undefined, target: Placement | undefined, signal: AbortSignal) {
    const settings: SandboxOpts = {
      ...await access(signal),
      idempotencyKey: target?.generation ?? randomUUID(),
      metadata: target ? metadata(target) : { zero_build: "true" },
      timeoutMs, secure: true,
      network: {
        allowPublicTraffic: false, exposeLocalhostPorts: false, dnsServers: [], denyOut: [ALL_TRAFFIC],
      },
      lifecycle: target ? { onTimeout: "pause", autoResume: false, pausedRetentionMs } :
        { onTimeout: "kill", autoResume: false },
    };
    return template === undefined ? Sandbox.create(settings) : Sandbox.create(identifier(template), settings);
  }
  async function inspect(target: Placement & { machine: string }, signal: AbortSignal) {
    const auth = await access(signal);
    const info = await known(() => Sandbox.getInfo(identifier(target.machine), auth));
    ownership(info, target);
    signal.throwIfAborted();
    return { info, auth };
  }
  return {
    backend: "e2b-" + account,
    network: "deny-all",
    async prepare(seed, signal) {
      const instance = await launch(baseTemplate, undefined, signal);
      const client = workspace(instance, signal);
      try {
        isolated(await instance.getInfo({ signal }));
        await instance.files.makeDir(workspaceRoot, { signal });
        await seed(client);
        signal.throwIfAborted();
        await client.close();
        return identifier((await instance.createSnapshot({ mode: "filesystem", signal })).snapshotId);
      } finally {
        try { await client.close(); }
        finally { await instance.kill({ requestTimeoutMs: 5000 }); }
      }
    },
    async create(target, signal) {
      return identifier((await launch(target.template ?? baseTemplate, target, signal)).sandboxId);
    },
    async locate(target, signal) {
      const page = Sandbox.list({
        ...await access(signal), query: { metadata: metadata(target), state: ["running", "paused"] }, limit: 2,
      });
      const items = await page.nextItems({ signal });
      if (page.hasNext || items.length > 1) throw new SessionFailure("uncertain");
      const item = items[0];
      if (!item) return;
      ownership(item, target);
      return identifier(item.sandboxId);
    },
    async attach(target, signal) {
      const { info, auth } = await inspect(target, signal);
      isolated(info, pausedRetentionMs);
      const instance = await known(() => Sandbox.connect(target.machine, { ...auth, timeoutMs }));
      if (instance.sandboxId !== target.machine) throw new SessionFailure("policy");
      const current = await known(() => instance.getInfo({ signal }));
      ownership(current, target);
      isolated(current, pausedRetentionMs);
      signal.throwIfAborted();
      await instance.files.makeDir(workspaceRoot, { signal });
      return workspace(instance);
    },
    async pause(target, signal) {
      const { info, auth } = await inspect(target, signal);
      if (info.state === "running") await known(() => Sandbox.pause(target.machine, { ...auth, strict: true }));
    },
    async end(target, signal) {
      const { auth } = await inspect(target, signal);
      await Sandbox.kill(target.machine, auth);
    },
  };
}

export function createE2BSessions(journal: PlacementJournal, options: E2BSessionsOptions): SandboxSessions {
  return sandboxSessions(journal, driver(options), options.deadlineMs);
}
