/** 061 FR-009–010. Optional timer management and admission to a scoped queue. */
import { createHash } from "node:crypto";
import type { ScopedJobQueue, QueueJob, QueueScope } from "./index.js";

export type CalendarTime =
  | { readonly kind: "cron"; readonly cron: string; readonly timezone: string }
  | { readonly kind: "once"; readonly at: string; readonly timezone: string };

export interface ScheduleIdentity {
  readonly name: string;
  /** Saved remote identity. Never infer ownership from a display name. */
  readonly id: string;
}

export interface CalendarEntry extends ScheduleIdentity {
  readonly when: CalendarTime;
  readonly state: "active" | "paused";
  readonly jitterMinutes?: number;
  readonly activeUntil?: number;
}

export interface CalendarInput {
  readonly name: string;
  readonly when: CalendarTime;
  /** Opaque route revision. Never send message bodies or credentials. */
  readonly binding: string;
  readonly jitterMinutes?: number;
}

export interface CalendarPatch {
  readonly when?: CalendarTime;
  readonly binding?: string;
  readonly jitterMinutes?: number | null;
}

export interface CalendarPage {
  readonly entries: readonly CalendarEntry[];
  readonly cursor: string | null;
}

export interface ScheduleProvider {
  create(input: CalendarInput): Promise<CalendarEntry>;
  list(limit?: number, cursor?: string): Promise<CalendarPage>;
  inspect(saved: ScheduleIdentity): Promise<CalendarEntry>;
  binding(saved: ScheduleIdentity): Promise<string>;
  update(saved: ScheduleIdentity, patch: CalendarPatch): Promise<CalendarEntry>;
  pause(saved: ScheduleIdentity): Promise<CalendarEntry>;
  resume(saved: ScheduleIdentity, until?: number): Promise<CalendarEntry>;
  invoke(saved: ScheduleIdentity): Promise<void>;
  retire(saved: ScheduleIdentity): Promise<void>;
}

export type ScheduleIntent =
  | { readonly action: "list"; readonly limit: number; readonly cursor?: string }
  | { readonly action: "create"; readonly input: CalendarInput }
  | { readonly action: "update"; readonly saved: ScheduleIdentity; readonly patch: CalendarPatch }
  | { readonly action: "resume"; readonly saved: ScheduleIdentity; readonly until?: number }
  | { readonly action: "inspect" | "binding" | "pause" | "invoke" | "retire"; readonly saved: ScheduleIdentity };

export type SchedulePermission = (scope: QueueScope, intent: ScheduleIntent) => boolean | Promise<boolean>;

export class ScheduleError extends Error {
  constructor(readonly code: "configuration" | "permission" | "mismatch" | "unavailable" | "indeterminate") {
    super("Schedule operation failed (" + code + ")");
    this.name = "ScheduleError";
  }
}

function hash(values: string[]) {
  return createHash("sha256").update(JSON.stringify(values)).digest("hex");
}

export function scheduleNamespace(scope: QueueScope): string {
  const { application, tenant, principal, queue } = scope;
  if (![application, tenant, principal, queue].every(id => typeof id === "string" &&
      /^[A-Za-z0-9._:/-]{1,256}$/.test(id))) throw new ScheduleError("configuration");
  return "zero-" + hash(["scheduled-queue-v1", application, tenant, principal, queue]);
}

export interface ScheduledRoute extends ScheduleIdentity {
  readonly scope: QueueScope;
  readonly binding: string;
  readonly job: Pick<QueueJob, "kind" | "ref">;
}

export interface VerifiedOccurrence extends ScheduleIdentity {
  readonly namespace: string;
  readonly binding: string;
  readonly execution: string;
}

/** Call inside the authenticated transport. Only the host supplies the saved route and queue. */
export function bindScheduledRoute(
  route: ScheduledRoute,
  queue: ScopedJobQueue,
  current: (saved: ScheduledRoute) => Promise<boolean>,
) {
  const { application, tenant, principal, queue: channel } = route.scope;
  const scope = Object.freeze({ application, tenant, principal, queue: channel });
  const namespace = scheduleNamespace(scope);
  if (queue.matchesScope(scope) !== true) throw new ScheduleError("mismatch");
  const { id, name, binding } = route;
  const { kind, ref } = route.job;
  if (![id, name, binding, ref].every(v => typeof v === "string" && /^[A-Za-z0-9._:/-]{1,256}$/.test(v)) ||
      (kind !== "rebake" && kind !== "task")) throw new ScheduleError("configuration");
  const saved = Object.freeze({ id, name, binding, scope, job: Object.freeze({ kind, ref }) });

  return async function accept(event: VerifiedOccurrence) {
    const { execution } = event;
    if (event.id !== id || event.name !== name || event.namespace !== namespace || event.binding !== binding ||
        typeof execution !== "string" || !/^[A-Za-z0-9._:/-]{1,256}$/.test(execution)) {
      throw new ScheduleError("mismatch");
    }
    const key = hash(["scheduled-job-v1", namespace, id, execution]);
    try {
      if (await current(saved) !== true) throw new ScheduleError("permission");
    } catch (error) {
      if (error instanceof ScheduleError) throw error;
      throw new ScheduleError("unavailable");
    }
    return queue.publish({ kind, ref, key });
  };
}
