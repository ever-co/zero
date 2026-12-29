/** 060 FR-007–009. Private work journal for dispatchers sharing one authenticated root. */
import type { ChildGrant, RootIdentity } from "./types.js";

export type Terminal = "completed" | "cancelled" | "failed" | "expired" | "indeterminate";

export interface TaskSummary {
  readonly childId: string;
  readonly parent?: string;
  readonly agent: string;
  readonly tools: readonly string[];
  readonly depth: number;
  readonly steps: number;
  readonly cost: number;
  readonly status: "running" | Terminal;
  readonly progress: number;
}

export interface TaskNotice {
  /** Stable across publication attempts, including a lost acknowledgement. */
  readonly key: string;
  readonly childId: string;
  readonly status: Terminal;
}

export interface TaskMonitor {
  inspect(childId: string): TaskSummary | undefined;
  assignment(key: string): TaskSummary | undefined;
  cancel(childId?: string): void;
  /** Trusted operator only. Never dispatch the same assignment again after an uncertain effect. */
  abandon(childId: string): void;
  /** The sink must recheck its own audience and deduplicate by notice key. */
  publishOne(post: (notice: TaskNotice) => Promise<void>): Promise<boolean>;
}

export interface TaskLimits {
  readonly root: RootIdentity;
  readonly steps: number;
  readonly cost: number;
  readonly deadline: number;
  readonly maxDepth: number;
}

export interface TaskCoordinator extends TaskMonitor {
  remaining(): Readonly<{ steps: number; cost: number }>;
  reserve(grant: ChildGrant, parent?: string, assignment?: string): void;
  active(childId: string): boolean;
  report(childId: string, percent: number): void;
  finish(childId: string, status: "completed" | "failed" | "cancelled"): boolean;
}

export interface TaskJournal {
  /** Atomic reservations and terminal writes must complete before returning to the executor. */
  open(limits: TaskLimits): TaskCoordinator;
}
