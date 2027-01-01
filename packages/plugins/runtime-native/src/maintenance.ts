/** 059 FR-006. Process-local callback admission. Keep raw callbacks out of diagnostics. */
export interface CallbackGate {
  run<T>(callback: () => T | Promise<T>): Promise<T>;
  /** Permanently stop admission. Aborting the wait does not reopen the gate. */
  drain(signal?: AbortSignal): Promise<void>;
}

export function createCallbackGate(): CallbackGate {
  const active = new Set<Promise<void>>();
  let draining = false;
  return {
    async run(callback) {
      if (draining) throw new Error("Host is draining");
      let finish!: () => void;
      const done = new Promise<void>(resolve => { finish = resolve; });
      active.add(done);
      try { return await callback(); }
      finally { active.delete(done); finish(); }
    },
    async drain(signal) {
      draining = true;
      signal?.throwIfAborted();
      const done = Promise.all(active);
      if (!signal) { await done; return; }
      let abort!: () => void;
      try {
        await Promise.race([done, new Promise<never>((_, reject) => {
          abort = () => reject(signal.reason);
          signal.addEventListener("abort", abort, { once: true });
        })]);
      } finally {
        signal.removeEventListener("abort", abort);
      }
    },
  };
}
