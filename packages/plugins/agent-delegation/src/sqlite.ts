/** 060 FR-007–009. One host-owned SQLite connection per worker. No async work inside a transaction. */
import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import type { TaskJournal, TaskSummary, Terminal } from "./board.js";
import { DelegationError, type RootIdentity } from "./types.js";
import { positive } from "./policy.js";

function hash(values: unknown[]) {
  return createHash("sha256").update(JSON.stringify(values)).digest("hex");
}
function scopeOf({ application, tenant, principal, runId }: RootIdentity) {
  return hash(["tasks:v1", application, tenant, principal, runId]);
}
function valid(value: string) {
  return typeof value === "string" && !!value.trim() && Buffer.byteLength(value) <= 512 &&
    !/[\u0000-\u001f\u007f\ud800-\udfff]/u.test(value);
}
function summary(row?: Record<string, SQLOutputValue>): TaskSummary | undefined {
  if (!row) return;
  return {
    childId: String(row.id), ...(row.parent ? { parent: String(row.parent) } : {}),
    agent: String(row.agent), tools: JSON.parse(String(row.tools)), depth: Number(row.depth),
    steps: Number(row.steps), cost: Number(row.cost), progress: Number(row.progress),
    status: row.status as TaskSummary["status"],
  };
}

export function sqliteTaskJournal(db: DatabaseSync, policyVersion: string): TaskJournal {
  if (!valid(policyVersion)) throw new DelegationError("grant");
  db.exec(`
    CREATE TABLE IF NOT EXISTS zero_task_runs (
      scope TEXT PRIMARY KEY, policy TEXT NOT NULL, steps INTEGER NOT NULL, cost INTEGER NOT NULL,
      cancelled INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE TABLE IF NOT EXISTS zero_task_children (
      scope TEXT NOT NULL, id TEXT NOT NULL, parent TEXT, assignment TEXT,
      agent TEXT NOT NULL, tools TEXT NOT NULL, depth INTEGER NOT NULL,
      steps INTEGER NOT NULL, cost INTEGER NOT NULL, progress INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'running', notified INTEGER NOT NULL DEFAULT 0,
      lease TEXT, expires INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(scope,id), UNIQUE(scope,assignment)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS zero_task_parent ON zero_task_children(scope,parent);
    CREATE INDEX IF NOT EXISTS zero_task_notices ON zero_task_children(scope,notified,expires);
  `);
  function transaction<T>(work: () => T): T {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  return {
    open({ root, steps, cost, deadline, maxDepth }) {
      if (![steps, cost, deadline, maxDepth].every(positive) ||
          ![root.application, root.tenant, root.principal, root.runId].every(valid)) {
        throw new DelegationError("grant");
      }
      const scope = scopeOf(root);
      const policy = hash([policyVersion, steps, cost, deadline, maxDepth]);
      const run = db.prepare("SELECT policy,steps,cost,cancelled FROM zero_task_runs WHERE scope=?");
      const child = db.prepare("SELECT * FROM zero_task_children WHERE scope=? AND id=?");
      const task = db.prepare("SELECT * FROM zero_task_children WHERE scope=? AND assignment=?");
      const consume = db.prepare(`UPDATE zero_task_runs SET steps=steps-?, cost=cost-?
        WHERE scope=? AND cancelled=0 AND steps>=? AND cost>=?`);
      const add = db.prepare(`INSERT INTO zero_task_children
        (scope,id,parent,assignment,agent,tools,depth,steps,cost) VALUES(?,?,?,?,?,?,?,?,?)`);
      const all = db.prepare("UPDATE zero_task_children SET status=? WHERE scope=? AND status='running'");
      const descend = db.prepare(`WITH RECURSIVE tree(id) AS (
        SELECT id FROM zero_task_children WHERE scope=? AND parent=?
        UNION SELECT c.id FROM zero_task_children c JOIN tree t ON t.id=c.parent WHERE c.scope=?
      ) UPDATE zero_task_children SET status='cancelled'
        WHERE scope=? AND id IN (SELECT id FROM tree) AND status='running'`);
      const change = db.prepare(`UPDATE zero_task_children SET status=?, progress=CASE WHEN ?='completed'
        THEN 100 ELSE progress END WHERE scope=? AND id=? AND status='running'`);
      const advance = db.prepare(`UPDATE zero_task_children SET progress=?
        WHERE scope=? AND id=? AND status='running' AND progress<=?`);
      const claim = db.prepare(`UPDATE zero_task_children SET lease=?, expires=? WHERE scope=? AND id=(
        SELECT id FROM zero_task_children WHERE scope=? AND status!='running' AND notified=0
        AND expires<=? ORDER BY rowid LIMIT 1) RETURNING id,status`);
      const confirm = db.prepare(`UPDATE zero_task_children SET notified=?,lease=NULL,expires=0
        WHERE scope=? AND id=? AND lease=? AND expires>?`);

      transaction(() => {
        db.prepare("INSERT OR IGNORE INTO zero_task_runs(scope,policy,steps,cost) VALUES(?,?,?,?)")
          .run(scope, policy, steps, cost);
        if (run.get(scope)?.policy !== policy) throw new DelegationError("grant");
      });
      function expire() {
        if (Date.now() >= deadline) all.run("expired", scope);
      }
      function transition(id: string, outcome: Terminal) {
        return transaction(() => {
          expire();
          if (!change.run(outcome, outcome, scope, id).changes) return false;
          descend.run(scope, id, scope, scope);
          return true;
        });
      }
      function lookup(key: string) {
        if (!valid(key)) throw new DelegationError("grant");
        return hash([scope, key]);
      }
      return {
        remaining() {
          const row = run.get(scope)!;
          return { steps: Number(row.steps), cost: Number(row.cost) };
        },
        reserve(grant, parent, assignment) {
          const { childId, agent, tools, depth, steps, cost } = grant;
          if (!valid(childId) || (parent !== undefined && !valid(parent)) || scopeOf(grant.root) !== scope || grant.deadline !== deadline || !valid(agent) ||
              !tools.every(valid) || tools.length > 256 || ![depth, steps, cost].every(positive) ||
              depth > maxDepth || (depth === 1) !== (parent === undefined)) throw new DelegationError("grant");
          const key = assignment === undefined ? null : lookup(assignment);
          transaction(() => {
            if (Date.now() >= deadline) throw new DelegationError("deadline");
            if (run.get(scope)?.cancelled) throw new DelegationError("cancelled");
            if (parent) {
              const ancestor = child.get(scope, parent);
              if (ancestor?.status !== "running") throw new DelegationError("cancelled");
              if (Number(ancestor.depth) + 1 !== depth ||
                  !tools.every(name => JSON.parse(String(ancestor.tools)).includes(name))) {
                throw new DelegationError("grant");
              }
            }
            if (child.get(scope, childId) || (key && task.get(scope, key))) throw new DelegationError("duplicate");
            if (!consume.run(steps, cost, scope, steps, cost).changes) throw new DelegationError("budget");
            add.run(scope, childId, parent ?? null, key, agent, JSON.stringify(tools), depth, steps, cost);
          });
        },
        inspect(id) { expire(); return summary(child.get(scope, id)); },
        assignment(key) { expire(); return summary(task.get(scope, lookup(key))); },
        active(id) { return Date.now() < deadline && child.get(scope, id)?.status === "running"; },
        report(id, percent) {
          if (!Number.isInteger(percent) || percent < 0 || percent > 99) throw new DelegationError("grant");
          expire();
          if (!advance.run(percent, scope, id, percent).changes) {
            throw new DelegationError(child.get(scope, id)?.status === "running" ? "grant" : "cancelled");
          }
        },
        finish: transition,
        abandon(id) { transition(id, "indeterminate"); },
        cancel(id) {
          if (id !== undefined) { transition(id, "cancelled"); return; }
          transaction(() => {
            expire();
            db.prepare("UPDATE zero_task_runs SET cancelled=1 WHERE scope=?").run(scope);
            all.run("cancelled", scope);
          });
        },
        async publishOne(post) {
          expire();
          const lease = randomUUID();
          const now = Date.now();
          const row = claim.get(lease, now + 30_000, scope, scope, now);
          if (!row) return false;
          const childId = String(row.id);
          const key = hash([scope, childId, "terminal"]);
          try {
            await post(Object.freeze({ key, childId, status: row.status as Terminal }));
          } catch {
            confirm.run(0, scope, childId, lease, Date.now());
            throw new DelegationError("execution");
          }
          if (!confirm.run(1, scope, childId, lease, Date.now()).changes) throw new DelegationError("execution");
          return true;
        },
      };
    },
  };
}
