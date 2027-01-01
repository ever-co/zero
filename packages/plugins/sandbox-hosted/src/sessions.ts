/** 072 FR-002–003. Network-free until the trusted host selects a session driver. */
import { SessionFailure, validPlacementField, type Placement, type PlacementJournal, type Request, type SandboxOwner } from "./journal.js";
import { resolveCredential, type CredentialSource } from "./credential.js";
export * from "./journal.js";

export async function sessionCredential(source: CredentialSource, name: string) {
  const credential = await resolveCredential(source, name);
  if (!credential?.trim()) throw new SessionFailure("unavailable");
  return credential.trim();
}

export interface RemoteProcess {
  readonly pid?: number;
  readonly stdin?: WritableStream<Uint8Array>;
  readonly stdout: ReadableStream<Uint8Array>;
  readonly stderr: ReadableStream<Uint8Array>;
  wait(): Promise<{exitCode:number}>;
  kill(): Promise<void>;
}
export interface WorkspaceConnection {
  readonly workspaceRoot: string;
  readFile(input: {path:string; signal?:AbortSignal}): Promise<Uint8Array | ReadableStream<Uint8Array> | null>;
  writeFiles(input: {files:readonly {path:string; content:Uint8Array}[]; signal?:AbortSignal}): Promise<void>;
  removePath(input: {path:string; force?:boolean; recursive?:boolean; signal?:AbortSignal}): Promise<void>;
  spawn(input: {
    command:string; workingDirectory:string; env:Readonly<Record<string,string>>; stdin?:boolean; signal?:AbortSignal;
  }): Promise<RemoteProcess>;
  /** Release this client's handles. Must not end the remote workspace. */
  close(): Promise<void>;
}

export interface SessionDriver {
  readonly backend: string;
  readonly network: "deny-all";
  /** Make an isolated build artifact, separate from user sessions. */
  prepare(seed: (connection: WorkspaceConnection) => Promise<void>, signal: AbortSignal): Promise<string>;
  create(target: Placement, signal: AbortSignal): Promise<string>;
  /** Never create or wake an instance here. An unresolved reservation stays pending. */
  locate(target: Placement, signal: AbortSignal): Promise<string | undefined>;
  attach(target: Placement & { machine:string }, signal: AbortSignal): Promise<WorkspaceConnection>;
  pause(target: Placement & { machine:string }, signal: AbortSignal): Promise<void>;
  end(target: Placement & { machine:string }, signal: AbortSignal): Promise<void>;
}
export interface SandboxSessions {
  readonly backend:string;
  prepare(seed: (connection:WorkspaceConnection) => Promise<void>, signal?:AbortSignal): Promise<string>;
  open(owner: SandboxOwner, request: Extract<Request,{kind:"start" | "resume"}>, signal?:AbortSignal):
    Promise<{generation:string; connection:WorkspaceConnection}>;
  idle(owner: SandboxOwner, generation?:string, signal?:AbortSignal): Promise<void>;
  end(owner: SandboxOwner, generation?:string, signal?:AbortSignal): Promise<void>;
}

function opaque(error: unknown, signal: AbortSignal) {
  return signal.aborted ? new SessionFailure("cancelled") :
    error instanceof SessionFailure ? error : new SessionFailure("unavailable");
}

async function limited<T>(ms: number, caller: AbortSignal | undefined, work:(signal:AbortSignal) => Promise<T>) {
  const timeout = AbortSignal.timeout(ms);
  const signal = caller ? AbortSignal.any([caller,timeout]) : timeout;
  if (signal.aborted) throw new SessionFailure("cancelled");
  let abort!: () => void;
  const cancelled = new Promise<never>((_,reject) => {
    abort = () => reject(new SessionFailure("cancelled"));
    signal.addEventListener("abort",abort,{once:true});
  });
  try {
    return await Promise.race([cancelled,work(signal)]);
  } catch (error) {
    throw opaque(error,signal);
  } finally { signal.removeEventListener("abort",abort); }
}

export function sandboxSessions(journal:PlacementJournal, driver:SessionDriver, deadlineMs = 30_000): SandboxSessions {
  if (driver.network !== "deny-all" || !Number.isInteger(deadlineMs) || deadlineMs < 500 || deadlineMs > 115_000)
    throw new SessionFailure("policy");
  const backend = driver.backend;
  async function run(owner:SandboxOwner, request:Request, caller?:AbortSignal) {
    if (caller?.aborted) throw new SessionFailure("cancelled");
    const work = journal.begin(owner,backend,request,deadlineMs+5000);
    if (!work) return;
    const { slot, generation, template } = work;
    const target = Object.freeze({slot,backend,generation,template,machine:work.machine});
    const invoke = async (signal:AbortSignal) => {
      const machine = target.machine ?? (work.job === "create"
        ? await driver.create(target,signal) : await driver.locate(target,signal));
      signal.throwIfAborted();
      if (!validPlacementField(machine)) throw new SessionFailure("uncertain");
      const current = Object.freeze({...target,machine});
      if (work.job === "pause") { await driver.pause(current,signal); return {kind:"paused" as const}; }
      if (work.job === "end") { await driver.end(current,signal); return {kind:"ended" as const}; }
      const connection = await driver.attach(current,signal);
      if (signal.aborted) {
        await connection.close();
        throw new SessionFailure("cancelled");
      }
      return {kind:"ready" as const, machine, connection};
    };
    let result: Awaited<ReturnType<typeof invoke>>;
    try {
      result = await limited(deadlineMs,caller,invoke);
    } catch (error) {
      // A late mutation may still be active. Leave its lease in place until expiry.
      if (error instanceof SessionFailure && error.code === "cancelled") throw error;
      if (error instanceof SessionFailure && error.code === "gone") {
        if (work.machine) {
          journal.finish(work,{kind:work.job === "end" ? "ended" : "gone"});
          if (work.job === "end" || work.job === "pause") return;
          throw error;
        }
        journal.finish(work,{kind:"failed"});
        throw new SessionFailure("uncertain");
      }
      journal.finish(work,{kind:"failed"});
      throw error;
    }
    try { journal.finish(work,result); }
    catch (error) {
      if (result.kind === "ready") await result.connection.close().catch(() => {});
      throw error;
    }
    if (result.kind === "ready") return {generation,connection:result.connection};
  }
  return {
    backend,
    prepare: (seed,signal) => limited(deadlineMs,signal,active => driver.prepare(seed,active)),
    async open(owner,request,signal) {
      if (request.kind !== "start" && request.kind !== "resume") throw new SessionFailure("invalid");
      const result = await run(owner,request,signal);
      if (!result) throw new SessionFailure("unavailable");
      return result;
    },
    async idle(owner,generation,signal) { await run(owner,{kind:"idle",generation},signal); },
    async end(owner,generation,signal) { await run(owner,{kind:"end",generation},signal); },
  };
}
