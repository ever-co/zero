/**
 * Native schedule timing (035 FR-007, 059 FR-004).
 * Instants are UTC epoch milliseconds. Calendar expressions have minute precision.
 */
export type NativeCadence =
  | { readonly kind: "once"; readonly at: number }
  | { readonly kind: "interval"; readonly startAt: number; readonly everyMs: number }
  | { readonly kind: "cron"; readonly startAt: number; readonly cron: string };

export function instant(time: number): number {
  if (!Number.isSafeInteger(time) || time < 0 || !Number.isFinite(new Date(time).getTime())) {
    throw new Error("Expected UTC epoch milliseconds");
  }
  return time;
}

/** Accept the existing declarative schedule cadence vocabulary, never command text. */
export function nativeCadence(value: string, startAt: number): NativeCadence {
  instant(startAt);
  const input = value.trim().toLowerCase();
  const named = new Map([
    ["hourly", "0 * * * *"], ["daily", "0 0 * * *"],
    ["weekly", "0 0 * * 0"], ["monthly", "0 0 1 * *"],
  ]);
  const interval = /^every\s+(\d+)\s*([smhd])$/.exec(input);
  if (interval) {
    const unit = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[interval[2]!]!;
    return normalizeCadence({ kind: "interval", startAt, everyMs: Number(interval[1]) * unit });
  }
  return normalizeCadence({ kind: "cron", startAt, cron: named.get(input) ?? input });
}

/** Numeric fields support sets, closed ranges and positive steps over ranges or wildcards. */
function field(source: string, min: number, max: number): number[] {
  const values = new Set<number>();
  for (const part of source.split(",")) {
    const matches = /^(\*|\d{1,2})(?:-(\d{1,2}))?(?:\/(\d{1,2}))?$/.exec(part);
    if (!matches) throw new Error("Invalid UTC cron field");
    const [, first, last, step] = matches;
    const all = first === "*";
    const from = all ? min : Number(first);
    const to = all ? max : Number(last ?? first);
    const by = Number(step ?? 1);
    if ((all && last) || (!all && !last && step) || from < min || to > max || from > to || by === 0) {
      throw new Error("Invalid UTC cron bounds");
    }
    for (let n = from; n <= to; n += by) values.add(n);
  }
  return [...values].sort((a, b) => a - b);
}

function cronAtOrAfter(cron: string, time: number): number {
  const parts = cron.split(" ");
  if (parts.length !== 5 || cron.length > 256) throw new Error("Expected a five-field UTC cron");
  const minutes = field(parts[0]!, 0, 59);
  const hours = field(parts[1]!, 0, 23);
  const days = field(parts[2]!, 1, 31);
  const months = field(parts[3]!, 1, 12);
  const weekdays = field(parts[4]!, 0, 7).map(n => n % 7);
  const either = parts[2] !== "*" && parts[4] !== "*";
  const midnight = Math.floor(time / 86_400_000) * 86_400_000;
  // At most eight years between leap days, including the skipped century leap year.
  for (let offset = 0; offset <= 8 * 366; offset++) {
    const day = midnight + offset * 86_400_000;
    const date = new Date(day);
    if (!months.includes(date.getUTCMonth() + 1)) continue;
    const dom = days.includes(date.getUTCDate());
    const dow = weekdays.includes(date.getUTCDay());
    if (!(either ? dom || dow : dom && dow)) continue;
    for (const hour of hours) {
      for (const minute of minutes) {
        const candidate = day + (hour * 60 + minute) * 60_000;
        if (candidate >= time) return instant(candidate);
      }
    }
  }
  throw new Error("UTC cron has no reachable occurrence");
}

export function normalizeCadence(when: NativeCadence): NativeCadence {
  switch (when.kind) {
    case "once": return { kind: "once", at: instant(when.at) };
    case "interval": {
      if (!Number.isSafeInteger(when.everyMs) || when.everyMs < 1000) throw new Error("Invalid interval");
      instant(when.startAt + when.everyMs);
      return { kind: "interval", startAt: instant(when.startAt), everyMs: when.everyMs };
    }
    case "cron": {
      const cron = when.cron.trim().replace(/\s+/g, " ");
      cronAtOrAfter(cron, instant(when.startAt));
      return { kind: "cron", startAt: when.startAt, cron };
    }
    default: throw new Error("Unsupported schedule cadence");
  }
}

/** Coalesce missed ticks after success. A failed attempt keeps its original due instant. */
export function dueTime(when: NativeCadence, completedAt?: number): number | null {
  switch (when.kind) {
    case "once": return completedAt === undefined ? when.at : null;
    case "cron": return cronAtOrAfter(when.cron, completedAt === undefined ? when.startAt : completedAt + 1);
    case "interval": {
      if (completedAt === undefined) return when.startAt;
      const periods = Math.floor((completedAt - when.startAt) / when.everyMs) + 1;
      return instant(when.startAt + periods * when.everyMs);
    }
  }
}
