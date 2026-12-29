//! 060 FR-010. The same private journal format as the TypeScript worker.
//! An immediate transaction serializes admission. No callback holds a database lock.
use super::{Budget, Limits, Notice, Result, SAFE, Status, Task, TaskError, TaskJournal, valid};
use crate::{Scope, interaction::now_ms};
use rusqlite::{Connection, OpenFlags, OptionalExtension, TransactionBehavior, params};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fmt::Write;
use std::path::Path;
use std::time::Duration;
use uuid::Uuid;

impl From<rusqlite::Error> for TaskError {
    fn from(_: rusqlite::Error) -> Self {
        Self::Storage
    }
}

fn now() -> Result<u64> {
    now_ms().map_err(|_| TaskError::Storage)
}

fn hash(values: impl Serialize) -> Result<String> {
    let bytes = serde_json::to_vec(&values).map_err(|_| TaskError::Grant)?;
    let mut key = String::with_capacity(64);
    for b in Sha256::digest(bytes) {
        write!(key, "{b:02x}").expect("write to string");
    }
    Ok(key)
}
fn parse(value: &str) -> rusqlite::Result<Status> {
    Ok(match value {
        "running" => Status::Running,
        "completed" => Status::Completed,
        "cancelled" => Status::Cancelled,
        "failed" => Status::Failed,
        "expired" => Status::Expired,
        "indeterminate" => Status::Indeterminate,
        _ => return Err(rusqlite::Error::InvalidQuery),
    })
}
fn amount(row: &rusqlite::Row<'_>, column: &str) -> rusqlite::Result<u64> {
    let n = row.get::<_, i64>(column)?;
    u64::try_from(n)
        .ok()
        .filter(|n| *n <= SAFE)
        .ok_or(rusqlite::Error::InvalidQuery)
}

fn number(n: u64) -> Result<i64> {
    i64::try_from(n).map_err(|_| TaskError::Storage)
}

fn read(row: &rusqlite::Row<'_>) -> rusqlite::Result<Task> {
    Ok(Task {
        id: row.get("id")?,
        parent: row.get("parent")?,
        agent: row.get("agent")?,
        tools: serde_json::from_str(&row.get::<_, String>("tools")?)
            .map_err(|_| rusqlite::Error::InvalidQuery)?,
        depth: amount(row, "depth")?,
        budget: Budget {
            steps: amount(row, "steps")?,
            cost: amount(row, "cost")?,
        },
        progress: row.get("progress")?,
        status: parse(&row.get::<_, String>("status")?)?,
    })
}
fn by_id(db: &Connection, scope: &str, id: &str) -> Result<Option<Task>> {
    Ok(db
        .query_row(
            "SELECT * FROM zero_task_children WHERE scope=? AND id=?",
            params![scope, id],
            read,
        )
        .optional()?)
}

pub struct SqliteTasks {
    db: Connection,
    scope: String,
    deadline: u64,
    max_depth: u64,
}
impl SqliteTasks {
    pub fn open(path: impl AsRef<Path>, identity: &Scope, limits: &Limits<'_>) -> Result<Self> {
        let path = path.as_ref();
        let Budget { steps, cost } = limits.budget;
        let deadline = limits.deadline_ms;
        let max_depth = limits.max_depth;
        let actor = [
            identity.application(),
            identity.tenant(),
            identity.principal(),
            limits.run_id,
        ];
        if !path.is_absolute()
            || !actor.into_iter().all(valid)
            || !valid(limits.revision)
            || [steps, cost, deadline, max_depth]
                .into_iter()
                .any(|n| n == 0 || n > SAFE)
        {
            return Err(TaskError::Grant);
        }
        let scope = hash(("tasks:v1", actor[0], actor[1], actor[2], actor[3]))?;
        let policy = hash((limits.revision, steps, cost, deadline, max_depth))?;
        let mut db = Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE,
        )?;
        db.busy_timeout(Duration::from_secs(5))?;
        db.execute_batch(
            "PRAGMA synchronous=FULL;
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
    CREATE INDEX IF NOT EXISTS zero_task_notices ON zero_task_children(scope,notified,expires);",
        )?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute(
            "INSERT OR IGNORE INTO zero_task_runs(scope,policy,steps,cost) VALUES(?,?,?,?)",
            params![scope, policy, number(steps)?, number(cost)?],
        )?;
        let existing: String = tx.query_row(
            "SELECT policy FROM zero_task_runs WHERE scope=?",
            [&scope],
            |row| row.get(0),
        )?;
        if existing != policy {
            return Err(TaskError::Grant);
        }
        tx.commit()?;
        Ok(Self {
            db,
            scope,
            deadline,
            max_depth,
        })
    }
    fn expire(&self) -> Result<bool> {
        if now()? < self.deadline {
            return Ok(false);
        }
        self.db.execute(
            "UPDATE zero_task_children SET status='expired' WHERE scope=? AND status='running'",
            [&self.scope],
        )?;
        Ok(true)
    }
    fn key(&self, key: &str) -> Result<String> {
        if !valid(key) {
            return Err(TaskError::Grant);
        }
        hash((&self.scope, key))
    }
}
impl TaskJournal for SqliteTasks {
    fn remaining(&self) -> Result<Budget> {
        Ok(self.db.query_row(
            "SELECT steps,cost FROM zero_task_runs WHERE scope=?",
            [&self.scope],
            |r| {
                Ok(Budget {
                    steps: amount(r, "steps")?,
                    cost: amount(r, "cost")?,
                })
            },
        )?)
    }
    fn inspect(&self, id: &str) -> Result<Option<Task>> {
        self.expire()?;
        by_id(&self.db, &self.scope, id)
    }
    fn assignment(&self, key: &str) -> Result<Option<Task>> {
        self.expire()?;
        Ok(self
            .db
            .query_row(
                "SELECT * FROM zero_task_children WHERE scope=? AND assignment=?",
                params![self.scope, self.key(key)?],
                read,
            )
            .optional()?)
    }
    fn reserve(&mut self, task: &Task, key: Option<&str>) -> Result<()> {
        let Budget { steps, cost } = task.budget;
        let depth = task.depth;
        if !valid(&task.id)
            || !valid(&task.agent)
            || task.tools.len() > 256
            || task
                .tools
                .iter()
                .enumerate()
                .any(|(i, name)| !valid(name) || task.tools[..i].contains(name))
            || [steps, cost].iter().any(|n| *n == 0 || *n > SAFE)
            || depth == 0
            || depth > self.max_depth
            || (depth == 1) != task.parent.is_none()
            || task.progress != 0
            || task.status != Status::Running
        {
            return Err(TaskError::Grant);
        }
        let assignment = key.map(|k| self.key(k)).transpose()?;
        let tools = serde_json::to_string(&task.tools).map_err(|_| TaskError::Grant)?;
        let scope = &self.scope;
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        if now()? >= self.deadline {
            return Err(TaskError::Expired);
        }
        if tx.query_row(
            "SELECT cancelled FROM zero_task_runs WHERE scope=?",
            [scope],
            |r| r.get::<_, bool>(0),
        )? {
            return Err(TaskError::Cancelled);
        }
        if let Some(parent) = &task.parent {
            let ancestor = by_id(&tx, scope, parent)?.ok_or(TaskError::Cancelled)?;
            if ancestor.status != Status::Running {
                return Err(TaskError::Cancelled);
            }
            if ancestor.depth != depth - 1 || task.tools.iter().any(|t| !ancestor.tools.contains(t))
            {
                return Err(TaskError::Grant);
            }
        }
        let (steps, cost, depth) = (number(steps)?, number(cost)?, number(depth)?);
        if tx.execute("INSERT INTO zero_task_children(scope,id,parent,assignment,agent,tools,depth,steps,cost)
            VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING",
            params![scope, task.id, task.parent, assignment, task.agent, tools, depth, steps, cost])? != 1 {
            return Err(TaskError::Duplicate);
        }
        if tx.execute("UPDATE zero_task_runs SET steps=steps-?,cost=cost-? WHERE scope=? AND steps>=? AND cost>=?",
           params![steps, cost, scope, steps, cost])? != 1 {
            return Err(TaskError::Budget);
        }
        tx.commit()?;
        Ok(())
    }
    fn report(&mut self, id: &str, percent: u8) -> Result<()> {
        if percent >= 100 {
            return Err(TaskError::Grant);
        }
        if self.expire()? {
            return Err(TaskError::Expired);
        }
        if self.db.execute(
            "UPDATE zero_task_children SET progress=?
            WHERE scope=? AND id=? AND status='running' AND progress<=?",
            params![percent, self.scope, id, percent],
        )? != 1
        {
            return Err(
                if self
                    .inspect(id)?
                    .is_some_and(|t| t.status == Status::Running)
                {
                    TaskError::Grant
                } else {
                    TaskError::Cancelled
                },
            );
        }
        Ok(())
    }
    fn finish(&mut self, id: &str, status: Status) -> Result<()> {
        let next = match status {
            Status::Completed => "completed",
            Status::Failed => "failed",
            Status::Cancelled => "cancelled",
            Status::Indeterminate => "indeterminate",
            _ => return Err(TaskError::Grant),
        };
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        if now()? >= self.deadline {
            tx.execute(
                "UPDATE zero_task_children SET status='expired' WHERE scope=? AND status='running'",
                [&self.scope],
            )?;
            tx.commit()?;
            return Err(TaskError::Expired);
        }
        if tx.execute("UPDATE zero_task_children SET status=?1,progress=CASE WHEN ?1='completed' THEN 100 ELSE progress END
            WHERE scope=?2 AND id=?3 AND status='running'",params![next, self.scope, id])? != 1 {
            return Err(TaskError::Cancelled);
        }
        tx.execute("WITH RECURSIVE tree(id) AS (
            SELECT id FROM zero_task_children WHERE scope=?1 AND parent=?2
            UNION SELECT c.id FROM zero_task_children c JOIN tree t ON t.id=c.parent WHERE c.scope=?1)
            UPDATE zero_task_children SET status='cancelled' WHERE scope=?1 AND id IN(SELECT id FROM tree)
            AND status='running'",params![self.scope, id])?;
        tx.commit()?;
        Ok(())
    }
    fn cancel(&mut self) -> Result<()> {
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let status = if now()? >= self.deadline {
            "expired"
        } else {
            "cancelled"
        };
        tx.execute(
            "UPDATE zero_task_runs SET cancelled=1 WHERE scope=?",
            [&self.scope],
        )?;
        tx.execute(
            "UPDATE zero_task_children SET status=? WHERE scope=? AND status='running'",
            params![status, self.scope],
        )?;
        tx.commit()?;
        Ok(())
    }
    fn publish_one(&mut self, post: &mut dyn FnMut(&Notice) -> Result<()>) -> Result<bool> {
        self.expire()?;
        let lease = Uuid::new_v4().to_string();
        let instant = number(now()?)?;
        let claimed = self
            .db
            .query_row(
                "UPDATE zero_task_children SET lease=?1, expires=?2 WHERE scope=?3 AND id=(
            SELECT id FROM zero_task_children WHERE scope=?3 AND status!='running' AND notified=0
            AND expires<=?4 ORDER BY rowid LIMIT 1) RETURNING id,status",
                params![lease, instant + 30000, self.scope, instant],
                |r| Ok((r.get::<_, String>(0)?, parse(&r.get::<_, String>(1)?)?)),
            )
            .optional()?;
        let Some((child_id, status)) = claimed else {
            return Ok(false);
        };
        let key = hash((&self.scope, &child_id, "terminal"))?;
        let notice = Notice {
            key,
            child_id,
            status,
        };
        let ok = post(&notice).is_ok();
        if self.db.execute(
            "UPDATE zero_task_children SET notified=?,lease=NULL,expires=0
            WHERE scope=? AND id=? AND lease=? AND expires>?",
            params![ok, self.scope, notice.child_id, lease, number(now()?)?],
        )? != 1
            || !ok
        {
            return Err(TaskError::Execution);
        }
        Ok(true)
    }
}
