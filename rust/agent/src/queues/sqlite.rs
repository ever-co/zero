//! 061 FR-003–005, FR-012. Competing consumers on the shared SQLite job and receipt tables.
use super::*;
use rusqlite::{Connection, OptionalExtension, params};
use std::time::{SystemTime, UNIX_EPOCH};
use uuid::Uuid;

const LEASE_MS: i64 = 300_000;

fn now() -> Result<i64> {
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| Error::Unavailable)?
        .as_millis();
    i64::try_from(ms)
        .ok()
        .filter(|n| *n <= i64::MAX - 3_600_000)
        .ok_or(Error::Unavailable)
}

impl From<rusqlite::Error> for Error {
    fn from(_: rusqlite::Error) -> Self {
        Error::Unavailable
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    v: u8,
    partition: String,
    job: Job,
}

struct Claim {
    operation: String,
    body: String,
    attempt: i64,
    token: String,
}

struct Receipt {
    id: String,
    token: String,
}

/// One host-owned connection. Keep autocommit enabled and locks out of the handler.
pub struct SqliteQueue<'a> {
    db: &'a Connection,
    scope: Scope<'a>,
    partition: String,
    options: Options,
    allow: &'a dyn Fn(Scope<'_>, Access) -> bool,
}

impl<'a> SqliteQueue<'a> {
    pub fn new(
        db: &'a Connection,
        scope: Scope<'a>,
        options: Options,
        allow: &'a dyn Fn(Scope<'_>, Access) -> bool,
    ) -> Result<Self> {
        if !(1..=100).contains(&options.max_attempts)
            || !(1..=3600).contains(&options.retry_seconds)
        {
            return Err(Error::Invalid);
        }
        Ok(Self {
            db,
            scope,
            partition: scope.partition()?,
            options,
            allow,
        })
    }

    fn check(&self, action: Access) -> Result<()> {
        if !(self.allow)(self.scope, action) {
            return Err(Error::Permission);
        }
        self.autocommit()
    }

    fn autocommit(&self) -> Result<()> {
        if !self.db.is_autocommit() {
            return Err(Error::Unavailable);
        }
        Ok(())
    }

    fn prepare(&self, action: Access) -> Result<()> {
        self.check(action)?;
        self.db.execute_batch(
            "CREATE TABLE IF NOT EXISTS zero_queue_jobs (
               partition TEXT NOT NULL, operation TEXT NOT NULL, body TEXT NOT NULL,
               available INTEGER NOT NULL, attempt INTEGER NOT NULL DEFAULT 0,
               token TEXT, settled INTEGER NOT NULL DEFAULT 0,
               PRIMARY KEY (partition, operation)
             ) STRICT;
             CREATE INDEX IF NOT EXISTS zero_queue_ready
               ON zero_queue_jobs (partition, settled, available);",
        )?;
        Ok(())
    }

    fn claim(&self) -> Result<Option<Claim>> {
        let start = now()?;
        let token = Uuid::new_v4().to_string();
        Ok(self.db.query_row(
            "UPDATE zero_queue_jobs SET token = ?, available = ?, attempt = attempt + 1
             WHERE rowid = (
               SELECT rowid FROM zero_queue_jobs
               WHERE partition = ? AND settled = 0 AND available <= ?
               ORDER BY available, rowid LIMIT 1
             ) RETURNING operation, CASE WHEN length(CAST(body AS BLOB)) <= 4096 THEN body ELSE '' END, attempt",
            params![token, start + LEASE_MS, self.partition, start],
            |r| Ok(Claim { operation: r.get(0)?, body: r.get(1)?, attempt: r.get(2)?, token: token.clone() })
        ).optional()?)
    }

    fn decode(&self, claim: &Claim) -> std::result::Result<Delivery, &'static str> {
        // Derived struct decoders can accept positional arrays. Only JSON objects are portable.
        let shape: serde_json::Value =
            serde_json::from_str(&claim.body).map_err(|_| "malformed")?;
        if !shape.get("job").is_some_and(serde_json::Value::is_object) {
            return Err("malformed");
        }
        let body: Envelope = serde_json::from_str(&claim.body).map_err(|_| "malformed")?;
        if body.v != 1 {
            return Err("malformed");
        }
        if self.partition != body.partition {
            return Err("foreign");
        }
        let operation_id = self.scope.operation(&body.job).map_err(|_| "malformed")?;
        if operation_id != claim.operation {
            return Err("malformed");
        }
        Ok(Delivery {
            job: body.job,
            operation_id,
            attempt: u64::try_from(claim.attempt).map_err(|_| "malformed")?,
        })
    }

    fn deliver(
        &self,
        claim: &Claim,
        handle: &mut dyn FnMut(&Delivery) -> Decision,
    ) -> Result<Poll> {
        let decoded = self.decode(claim);
        let id = match &decoded {
            Ok(valid) => valid.operation_id.clone(),
            Err(_) => digest(&["poison", &self.partition, &claim.operation])?,
        };
        let receipt = Receipt {
            id,
            token: Uuid::new_v4().to_string(),
        };
        self.db.execute_batch(
            "CREATE TABLE IF NOT EXISTS zero_queue_receipts (
               partition TEXT NOT NULL, operation TEXT NOT NULL, attempt INTEGER NOT NULL,
               token TEXT NOT NULL, expires INTEGER NOT NULL, status TEXT NOT NULL, reason TEXT,
               PRIMARY KEY (partition, operation)
             ) STRICT;",
        )?;
        let start = now()?;
        let acquired = self.db.execute(
            "INSERT INTO zero_queue_receipts (partition, operation, attempt, token, expires, status)
             VALUES (?, ?, ?, ?, ?, 'pending')
             ON CONFLICT(partition, operation) DO UPDATE SET
               token = excluded.token, attempt = excluded.attempt, expires = excluded.expires
             WHERE status = 'pending' AND expires <= ?",
            params![self.partition, receipt.id, claim.attempt, receipt.token, start + LEASE_MS, start]
        )?;
        if acquired != 1 {
            let status: String = self.db.query_row(
                "SELECT status FROM zero_queue_receipts WHERE partition = ? AND operation = ?",
                params![self.partition, receipt.id],
                |r| r.get(0),
            )?;
            return match status.as_str() {
                "pending" => Ok(Poll::Retry),
                "ack" | "quarantined" => Ok(Poll::Duplicate),
                _ => Err(Error::LeaseLost),
            };
        }
        let max = i64::from(self.options.max_attempts);
        let (decision, reason) = match decoded {
            Err(reason) => (Decision::Reject, Some(reason)),
            Ok(_) if claim.attempt > max => (Decision::Reject, Some("exhausted")),
            Ok(delivery) => {
                self.check(Access::Consume)?;
                match handle(&delivery) {
                    Decision::Reject => (Decision::Reject, Some("rejected")),
                    Decision::Retry if claim.attempt >= max => {
                        (Decision::Reject, Some("exhausted"))
                    }
                    other => (other, None),
                }
            }
        };
        let (status, outcome) = match decision {
            Decision::Ack => ("ack", Poll::Ack),
            Decision::Retry => ("pending", Poll::Retry),
            Decision::Reject => ("quarantined", Poll::Quarantined),
        };
        self.autocommit()?;
        if self.db.execute(
            "UPDATE zero_queue_receipts SET status = ?, reason = ?, expires = 0
             WHERE partition = ? AND operation = ? AND token = ? AND status = 'pending' AND expires > ?",
            params![status, reason, self.partition, receipt.id, receipt.token, now()?],
        )? != 1 {
            return Err(Error::LeaseLost);
        }
        Ok(outcome)
    }
}

impl JobQueue for SqliteQueue<'_> {
    fn scope(&self) -> Scope<'_> {
        self.scope
    }

    fn publish(&self, job: &Job) -> Result<String> {
        let operation = self.scope.operation(job)?;
        self.prepare(Access::Publish)?;
        let body = serde_json::to_string(&Envelope {
            v: 1,
            partition: self.partition.clone(),
            job: job.clone(),
        })
        .map_err(|_| Error::Invalid)?;
        self.db.execute(
            "INSERT INTO zero_queue_jobs (partition, operation, body, available) VALUES (?, ?, ?, ?)
             ON CONFLICT(partition, operation) DO NOTHING",
            params![self.partition, operation, body, now()?],
        )?;
        Ok(operation)
    }

    fn poll(&self, handle: &mut dyn FnMut(&Delivery) -> Decision) -> Result<Poll> {
        self.prepare(Access::Consume)?;
        let Some(claim) = self.claim()? else {
            return Ok(Poll::Idle);
        };
        if claim.attempt < 1 || claim.attempt > 9_007_199_254_740_991 {
            return Err(Error::Unavailable);
        }
        let outcome = self.deliver(&claim, handle)?;
        let finished = now()?;
        let available = finished + i64::from(self.options.retry_seconds) * 1000;
        if self.db.execute(
            "UPDATE zero_queue_jobs SET settled = ?, available = ?, token = NULL
             WHERE partition = ? AND operation = ? AND token = ? AND available > ?",
            params![
                outcome != Poll::Retry,
                available,
                self.partition,
                claim.operation,
                claim.token,
                finished
            ],
        )? != 1
        {
            return Err(Error::LeaseLost);
        }
        Ok(outcome)
    }
}
