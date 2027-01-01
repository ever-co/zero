/** 061 FR-009–010. Optional Vercel Schedules management for a trusted queue consumer. */
import { SchedulesClient, type Schedule, type ScheduleQueueMessage } from "@vercel/schedules";
import type { ScopedJobQueue, QueueScope } from "@ever-zero/queue";
import {
  bindScheduledRoute, scheduleNamespace, ScheduleError, type CalendarEntry, type CalendarTime,
  type SchedulePermission, type ScheduleIdentity, type ScheduleIntent, type ScheduleProvider, type ScheduledRoute,
} from "@ever-zero/queue/schedules";

export interface VercelSchedulesOptions {
  readonly scope: QueueScope;
  readonly projectId: string;
  readonly ownerId: string;
  /** Dedicated to authenticated schedule messages. Separate from the application queue. */
  readonly topic: string;
  readonly allow: SchedulePermission;
  readonly secret: (name: "VERCEL_OIDC_TOKEN") => string | undefined | Promise<string | undefined>;
}

const service = "https://vercel-schedules.com";

function requireInput(condition: unknown): asserts condition {
  if (!condition) throw new ScheduleError("configuration");
}
function match(condition: unknown): asserts condition {
  if (!condition) throw new ScheduleError("mismatch");
}
function label(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/.test(value);
}
function identity({ name, id }: ScheduleIdentity) {
  requireInput(label(id) && label(name));
  return Object.freeze({ name, id });
}
function jitter(value: number) {
  requireInput(Number.isInteger(value) && value >= 1 && value <= 15);
  return value;
}

function validField(field: string, lower: number, upper: number) {
  return field.split(",").every(value => {
    const part = /^(\*|\d{1,2})(?:-(\d{1,2}))?(?:\/(\d{1,2}))?$/.exec(value);
    if (!part || Number(part[3]) === 0) return false;
    const [, start, end, step] = part;
    if (start === "*") return end === undefined;
    return !(step && !end) && Number(start) >= lower && Number(start) <= Number(end ?? start) &&
      Number(end ?? start) <= upper;
  });
}

function timing(input: CalendarTime): CalendarTime {
  const { timezone } = input;
  requireInput(typeof timezone === "string" && timezone.length > 0 && timezone.length <= 128 && !/^[+-]/.test(timezone));
  try { new Intl.DateTimeFormat("en", { timeZone: timezone }); } catch { throw new ScheduleError("configuration"); }
  if (input.kind === "once") {
    requireInput(typeof input.at === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::00)?$/.test(input.at));
    const at = input.at.slice(0, 16);
    const date = new Date(at + "Z");
    requireInput(Number.isFinite(date.getTime()) && date.toISOString().slice(0, 16) === at);
    return Object.freeze({ kind: "once", at, timezone });
  }
  requireInput(input.kind === "cron" && typeof input.cron === "string" && input.cron.length <= 256);
  const fields = input.cron.trim().split(/\s+/);
  requireInput(fields.length === 5 && validField(fields[0]!, 0, 59) && validField(fields[1]!, 0, 23) &&
    validField(fields[2]!, 1, 31) && validField(fields[3]!, 1, 12) && validField(fields[4]!, 0, 7) &&
    (fields[2] === "*" || fields[4] === "*"));
  return Object.freeze({ kind: "cron", cron: fields.join(" "), timezone });
}

function expression(when: CalendarTime) {
  return {
    expression: when.kind === "once" ? { type: "single" as const, at: when.at } : { type: "cron" as const, cron: when.cron },
    timezone: when.timezone,
  };
}

function readBinding(payload: unknown): string {
  match(!!payload && typeof payload === "object" && Object.keys(payload).length === 1 &&
    Object.hasOwn(payload, "binding") && "binding" in payload && label(payload.binding));
  return payload.binding;
}

/** All calls require an explicit host grant. Bind the credential to the chosen deployment track. */
export function vercelSchedules(options: VercelSchedulesOptions): ScheduleProvider {
  const { projectId, ownerId, topic, allow, secret } = options;
  const { application, tenant, principal, queue } = options.scope;
  const scope = Object.freeze({ application, tenant, principal, queue });
  const namespace = scheduleNamespace(scope);
  requireInput(label(projectId) && label(ownerId) && typeof topic === "string" && /^[A-Za-z0-9_-]{1,256}$/.test(topic));

  function entry(row: Schedule, name?: string, id?: string): CalendarEntry {
    match(row?.ownerId === ownerId && row.projectId === projectId && row.namespace === namespace &&
      row.source === "dynamic" && row.target?.type === "queue" && row.target.topic === topic &&
      label(row.name) && label(row.scheduleId) && (!name || row.name === name) && (!id || row.scheduleId === id) &&
      (row.state === "active" || row.state === "inactive") &&
      (row.expression?.type === "cron" || row.expression?.type === "single") &&
      (row.activeUntil === undefined || (Number.isSafeInteger(row.activeUntil) && row.activeUntil > 0)));
    const when = timing(row.expression.type === "cron"
      ? { kind: "cron", cron: row.expression.cron, timezone: row.timezone }
      : { kind: "once", at: row.expression.at, timezone: row.timezone });
    return Object.freeze({
      name: row.name, id: row.scheduleId, when, state: row.state === "active" ? "active" : "paused",
      ...(row.jitter !== undefined ? { jitterMinutes: jitter(row.jitter) } : {}),
      ...(row.activeUntil !== undefined ? { activeUntil: row.activeUntil } : {}),
    });
  }

  async function run<T>(intent: ScheduleIntent,
    operation: (client: SchedulesClient, existing?: CalendarEntry) => Promise<T>): Promise<T> {
    Object.freeze(intent);
    let submitted = false;
    const authorize = async () => {
      if (await allow(scope, intent) !== true) throw new ScheduleError("permission");
    };
    try {
      await authorize();
      const token = (await secret("VERCEL_OIDC_TOKEN"))?.trim();
      requireInput(token);
      const client = new SchedulesClient({
        baseUrl: service, token,
        async fetch(input, init) {
          const request = new Request(input, init);
          const url = new URL(request.url);
          match(url.origin === service && /^\/v1\/schedules(?:\/|$)/.test(url.pathname));
          await authorize();
          if (request.method !== "GET") {
            match(!submitted);
            submitted = true;
          }
          return fetch(request, { redirect: "error", signal: AbortSignal.timeout(10_000) });
        },
      });
      let existing: CalendarEntry | undefined;
      if ("saved" in intent) {
        const { name, id } = intent.saved;
        existing = entry(await client.get({ name, namespace }), name, id);
      }
      const result = await operation(client, existing);
      await authorize();
      return result;
    } catch (error) {
      // A transport failure or loss of authority after submission requires reconciliation.
      if (submitted) throw new ScheduleError("indeterminate");
      if (error instanceof ScheduleError) throw error;
      throw new ScheduleError("unavailable");
    }
  }

  return {
    async list(limit = 20, cursor) {
      requireInput(Number.isInteger(limit) && limit >= 1 && limit <= 100 &&
        (cursor === undefined || (typeof cursor === "string" && !!cursor && cursor.length <= 2048)));
      const page = { limit, ...(cursor ? { cursor } : {}) };
      return run({ action: "list", ...page }, async client => {
        const result = await client.list({ namespace, ...page });
        match(Array.isArray(result.data) && result.data.length <= limit &&
          (result.cursor === null || (typeof result.cursor === "string" && !!result.cursor && result.cursor.length <= 2048)));
        return { entries: result.data.map(row => entry(row)), cursor: result.cursor };
      });
    },
    async create(input) {
      const { name, binding, jitterMinutes } = input;
      requireInput(label(name) && label(binding));
      const when = timing(input.when);
      const data = Object.freeze({ name, binding, when,
        ...(jitterMinutes !== undefined ? { jitterMinutes: jitter(jitterMinutes) } : {}) });
      return run({ action: "create", input: data }, async client => entry(await client.create({
        name, namespace, ...expression(when), target: { topic }, payload: { binding },
        ...(jitterMinutes !== undefined ? { jitter: jitterMinutes } : {}),
      }), name));
    },
    async inspect(input) {
      return run({ action: "inspect", saved: identity(input) }, async (_, existing) => existing!);
    },
    async binding(input) {
      const saved = identity(input);
      const key = { namespace, name: saved.name };
      return run({ action: "binding", saved }, async client => {
        const payload = await client.getPayload(key);
        match(payload && payload.bytes().length <= 4096);
        const binding = readBinding(payload.json());
        entry(await client.get(key), saved.name, saved.id);
        return binding;
      });
    },
    async update(input, change) {
      const saved = identity(input);
      const { binding, jitterMinutes } = change;
      const when = change.when === undefined ? undefined : timing(change.when);
      requireInput(when || binding !== undefined || jitterMinutes !== undefined);
      if (binding !== undefined) requireInput(label(binding));
      if (jitterMinutes != null) jitter(jitterMinutes);
      const patch = Object.freeze({ ...(when ? { when } : {}), ...(binding ? { binding } : {}),
        ...(jitterMinutes !== undefined ? { jitterMinutes } : {}) });
      return run({ action: "update", saved, patch }, async (client, existing) => {
        requireInput(!when || when.kind === existing!.when.kind);
        return entry(await client.update({ namespace, name: saved.name, ...(when ? expression(when) : {}),
          ...(binding ? { payload: { binding } } : {}), ...(jitterMinutes !== undefined ? { jitter: jitterMinutes } : {}),
        }), saved.name, saved.id);
      });
    },
    async pause(input) {
      const saved = identity(input);
      return run({ action: "pause", saved }, async client => {
        const result = entry(await client.disable({ namespace, name: saved.name }), saved.name, saved.id);
        match(result.state === "paused" && result.activeUntil === undefined);
        return result;
      });
    },
    async resume(input, until) {
      const saved = identity(input);
      if (until !== undefined) requireInput(Number.isSafeInteger(until) && until > Date.now());
      const window = until === undefined ? {} : { until };
      return run({ action: "resume", saved, ...window }, async client => {
        const result = entry(await client.enable({ namespace, name: saved.name, ...window }), saved.name, saved.id);
        match(result.state === "active" && result.activeUntil === until);
        return result;
      });
    },
    async invoke(input) {
      const saved = identity(input);
      return run({ action: "invoke", saved }, client => client.invoke({ namespace, name: saved.name }));
    },
    async retire(input) {
      const saved = identity(input);
      return run({ action: "retire", saved }, client => client.delete({ namespace, name: saved.name }));
    },
  };
}

/** Use only inside a verified queue callback on the configured schedule topic. */
export function vercelScheduledRoute(route: ScheduledRoute, queue: ScopedJobQueue, current: (saved: ScheduledRoute) => Promise<boolean>) {
  const accept = bindScheduledRoute(route, queue, current);
  return async (message: ScheduleQueueMessage) => {
    match(message?.source === "dynamic");
    return accept({ namespace: message.namespace, id: message.scheduleId, name: message.name,
      execution: message.executionId, binding: readBinding(message.payload) });
  };
}
