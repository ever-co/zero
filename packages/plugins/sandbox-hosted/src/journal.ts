/** 072 FR-001–002. One short-lived claim around each remote lifecycle operation. */
import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync, SQLOutputValue } from "node:sqlite";

export interface SandboxOwner {
  readonly installation: string;
  readonly tenant: string;
  readonly principal: string;
  readonly session: string;
}

export type Request =
  | { kind: "start"; template?: string }
  | { kind: "resume"; generation: string }
  | { kind: "idle" | "end"; generation?: string };

export type Job = "create" | "recover" | "attach" | "pause" | "end";
export interface Placement {
  readonly slot: string;
  readonly generation: string;
  readonly backend: string;
  readonly template?: string;
  readonly machine?: string;
}
export interface Claim extends Placement {
  readonly job: Job;
  readonly claim: string;
  readonly until: number;
}
export type Commit = { kind: "ready"; machine: string } | { kind: "paused" | "gone" | "ended" | "failed" };
export type Failure = "invalid" | "busy" | "stale" | "gone" | "unavailable" | "uncertain" | "cancelled" | "policy" | "limit";
export class SessionFailure extends Error {
  constructor(readonly code: Failure) { super("Sandbox session " + code); }
}
export interface PlacementJournal {
  /** Returns undefined when no remote work is needed. */
  begin(owner: SandboxOwner, backend: string, request: Request, leaseMs: number): Claim | undefined;
  finish(claim: Claim, result: Commit): void;
}

export const validPlacementField = (s: unknown): s is string => typeof s === "string" && s.trim() !== "" &&
  !/[\u0000-\u001f\u007f\ud800-\udfff]/u.test(s) && Buffer.byteLength(s) <= 512;
const safe = validPlacementField;
const uuid = (s: unknown): s is string => typeof s === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(s);
const provider = (s: unknown) => typeof s === "string" && /^[a-z][a-z0-9_-]{0,62}$/.test(s);

export function sandboxSlot(owner: SandboxOwner): string {
  const digest = createHash("sha256");
  for (const field of ["zero-sandbox-v1", owner.installation, owner.tenant, owner.principal, owner.session]) {
    if (!safe(field)) throw new SessionFailure("invalid");
    const length = Buffer.alloc(4);
    length.writeUInt32BE(Buffer.byteLength(field));
    digest.update(length).update(field);
  }
  return digest.digest("hex");
}

type Phase = "opening" | "ready" | "paused" | "ending" | "ended" | "gone";
interface Row extends Placement {
  readonly phase: Phase;
  readonly claim?: string;
  readonly until: number;
}
function decode(row: Record<string, SQLOutputValue> | undefined): Row | undefined {
  if (!row) return;
  const {slot, backend, generation, phase, machine, template, claim, until} = row;
  if (!safe(slot) || !provider(backend) || !uuid(generation) ||
      typeof phase !== "string" || !["opening","ready","paused","ending","gone","ended"].includes(phase) ||
      (template !== null && !safe(template)) || (machine !== null && !safe(machine)) ||
      (machine === null && ["ready","paused"].includes(phase)) || (phase === "opening" && machine !== null) ||
      typeof until !== "number" || !Number.isSafeInteger(until) || until < 0 ||
      (claim === null ? until !== 0 : !uuid(claim) || !until)) throw new SessionFailure("unavailable");
  return { slot, backend:backend as string, generation, phase:phase as Phase, until,
    machine:machine ?? undefined, template:template ?? undefined, claim:typeof claim === "string" ? claim : undefined };
}

function transition(row: Row, job: Job, result: Commit): Pick<Row, "machine" | "phase"> {
  const valid = row.phase === "ending" ? job === "end" :
    row.phase === "opening" ? job === "create" || job === "recover" :
    row.phase === "ready" && (job === "pause" || job === "attach");
  if (!valid) throw new SessionFailure("invalid");
  if (result.kind === "failed") return row;
  if (result.kind === "gone" && row.machine && job !== "end") return {phase:"gone"};
  if (job === "end" && result.kind === "ended") return {phase:"ended"};
  if (job === "pause" && result.kind === "paused") return {phase:"paused", machine:row.machine};
  if (["create","recover","attach"].includes(job) && result.kind === "ready" && safe(result.machine) &&
      (!row.machine || result.machine === row.machine)) return {phase:"ready", machine:result.machine};
  throw new SessionFailure("invalid");
}

export function sqlitePlacements(db: DatabaseSync, clock: () => number = Date.now): PlacementJournal {
  db.exec(`CREATE TABLE IF NOT EXISTS zero_sandbox_v1 (
    slot TEXT PRIMARY KEY, backend TEXT NOT NULL, generation TEXT NOT NULL,
    template TEXT, machine TEXT, phase TEXT NOT NULL, claim TEXT, until INTEGER NOT NULL
  ) STRICT`);
  const select = db.prepare("SELECT * FROM zero_sandbox_v1 WHERE slot=?");
  const save = db.prepare(`INSERT INTO zero_sandbox_v1(slot,backend,generation,template,machine,phase,claim,until)
    VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(slot) DO UPDATE SET backend=excluded.backend,
    generation=excluded.generation, template=excluded.template, machine=excluded.machine,
    phase=excluded.phase, claim=excluded.claim, until=excluded.until`);
  function atomic<T>(fn: (now: number) => T): T {
    let began = false;
    try {
      db.exec("BEGIN IMMEDIATE");
      began = true;
      const now = clock();
      if (!Number.isSafeInteger(now) || now < 0 || !Number.isSafeInteger(now + 120000)) throw new SessionFailure("invalid");
      const result = fn(now);
      db.exec("COMMIT");
      return result;
    } catch (error) {
      if (began) try { db.exec("ROLLBACK"); } catch { /* Database failure is opaque. */ }
      if (error instanceof SessionFailure) throw error;
      throw new SessionFailure("unavailable");
    }
  }
  return {
    begin(owner, backend, request, leaseMs) {
      const slot = sandboxSlot(owner);
      if (!provider(backend) || !Number.isInteger(leaseMs) || leaseMs < 1000 || leaseMs > 120000 ||
          !["start","resume","idle","end"].includes(request.kind) ||
          (request.kind === "start" ? request.template !== undefined && !safe(request.template) :
            (request.generation !== undefined || request.kind === "resume") && !uuid(request.generation)))
        throw new SessionFailure("invalid");
      return atomic(now => {
        let row = decode(select.get(slot));
        if (request.kind !== "start" && request.generation) {
          if (!row) throw new SessionFailure("unavailable");
          if (request.generation !== row.generation) throw new SessionFailure("stale");
        }
        if (row && row.until > now) throw new SessionFailure("busy");
        let job: Job;
        if (!row || row.phase === "gone" || row.phase === "ended") {
          if (request.kind === "resume") throw new SessionFailure("gone");
          if (request.kind !== "start") return;
          row = { slot, backend, generation:randomUUID(), phase:"opening", template:request.template, until:0 };
          job = "create";
        } else {
          if (row.backend !== backend) throw new SessionFailure("policy");
          if (request.kind === "end") job = "end";
          else if (row.phase === "ending") throw new SessionFailure("uncertain");
          else if (request.kind === "idle") {
            if (row.phase === "paused") return;
            if (row.phase === "opening") throw new SessionFailure("uncertain");
            job = "pause";
          } else if (row.phase === "opening") job = "recover";
          else job = "attach";
        }
        const claim = randomUUID(), until = now + leaseMs;
        const { generation, template, machine } = row;
        save.run(slot, backend, generation, template ?? null, machine ?? null, job === "end" ? "ending" : job === "attach" ? "ready" : row.phase, claim, until);
        return Object.freeze({ slot, backend, generation, template, machine, job, claim, until });
      });
    },
    finish(work, result) {
      atomic(now => {
        const row = decode(select.get(work.slot));
        if (!row || row.claim !== work.claim || !row.claim || row.generation !== work.generation ||
            row.until <= now || row.backend !== work.backend || row.until !== work.until ||
            row.machine !== work.machine || row.template !== work.template) throw new SessionFailure("stale");
        const next = transition(row,work.job,result);
        save.run(row.slot, row.backend, row.generation, row.template ?? null, next.machine ?? null, next.phase, null, 0);
      });
    },
  };
}
