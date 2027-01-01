//! 059 FR-004. SQLite claims and conditional settlement.
use super::*;
use rusqlite::{Connection, OptionalExtension, params};
use std::time::Duration;
use uuid::Uuid;

impl From<rusqlite::Error> for Error {
    fn from(_: rusqlite::Error) -> Self {
        Error::Unavailable
    }
}

impl Source {
    fn parse(value: &str) -> Result<Self> {
        match value {
            "static" => Ok(Self::Static),
            "dynamic" => Ok(Self::Dynamic),
            _ => Err(Error::Unavailable),
        }
    }
}

fn nonnegative(value: i64) -> Result<u64> {
    u64::try_from(value).map_err(|_| Error::Unavailable)
}

fn definition(json: &str) -> Result<Schedule> {
    serde_json::from_str(json).map_err(|_| Error::Unavailable)
}

pub struct SqliteScheduler {
    db: Connection,
    application: String,
    zoned_app: String,
    options: Options,
}

/// Bind a fresh caller for each authenticated request. Keep the scheduler itself private.
pub struct Caller<'a> {
    worker: &'a SqliteScheduler,
    owner: Owner<'a>,
}

impl ScheduleControl for Caller<'_> {
    fn create(&self, schedule: &Schedule) -> Result<bool> {
        self.worker.add(self.owner, Source::Dynamic, schedule)
    }
    fn cancel(&self, id: &str) -> Result<bool> {
        self.worker.stop(self.owner, Source::Dynamic, id)
    }
    fn pause(&self, id: &str) -> Result<bool> {
        let key = self.worker.key(self.owner, Source::Dynamic, id)?;
        Ok(self.worker.db.execute(
            "UPDATE ever_zero_schedules SET status = 'paused', ready = NULL, lease = NULL
             WHERE key = ? AND status = 'active'",
            [key],
        )? == 1)
    }
    fn resume(&self, id: &str) -> Result<bool> {
        let key = self.worker.key(self.owner, Source::Dynamic, id)?;
        Ok(self.worker.db.execute(
            "UPDATE ever_zero_schedules SET status = 'active', ready = due
             WHERE key = ? AND status = 'paused'",
            [key],
        )? == 1)
    }
    fn entries(&self) -> Result<Vec<Entry>> {
        let mut query = self.worker.db.prepare(
            "SELECT source, definition, status, due FROM ever_zero_schedules
             WHERE app IN (?, ?) AND tenant = ? AND principal = ? ORDER BY source, key",
        )?;
        let mut rows = query.query(params![
            self.worker.application,
            self.worker.zoned_app,
            self.owner.tenant,
            self.owner.principal
        ])?;
        let mut entries = Vec::new();
        while let Some(row) = rows.next()? {
            entries.push(Entry {
                source: Source::parse(&row.get::<_, String>(0)?)?,
                schedule: definition(&row.get::<_, String>(1)?)?,
                status: match row.get::<_, String>(2)?.as_str() {
                    "active" => Status::Active,
                    "paused" => Status::Paused,
                    "completed" => Status::Completed,
                    "cancelled" => Status::Cancelled,
                    _ => return Err(Error::Unavailable),
                },
                due_at: row.get::<_, Option<i64>>(3)?.map(nonnegative).transpose()?,
            });
        }
        Ok(entries)
    }
}

impl SqliteScheduler {
    /// Supply a dedicated connection. No background timer is installed.
    pub fn new(db: Connection, application: &str, options: Options) -> Result<Self> {
        if !identifier(application)
            || ![options.lease_ms, options.retry_ms]
                .into_iter()
                .all(|v| (1..=86_400_000).contains(&v))
        {
            return Err(Error::Invalid);
        }
        db.busy_timeout(Duration::from_secs(5))?;
        db.execute_batch("CREATE TABLE IF NOT EXISTS ever_zero_schedules (
            key TEXT PRIMARY KEY, app TEXT NOT NULL, tenant TEXT NOT NULL, principal TEXT NOT NULL,
            source TEXT NOT NULL, definition TEXT NOT NULL, status TEXT NOT NULL,
            due INTEGER, ready INTEGER, lease TEXT, attempt INTEGER NOT NULL DEFAULT 0
        ) STRICT;
        CREATE INDEX IF NOT EXISTS ever_zero_schedules_due ON ever_zero_schedules(app, status, ready);
        CREATE INDEX IF NOT EXISTS ever_zero_schedules_owner ON ever_zero_schedules(app, tenant, principal);")?;
        Ok(Self {
            db,
            application: application.into(),
            zoned_app: format!("\u{1f}zone/v1/{application}"),
            options,
        })
    }

    fn key(&self, owner: Owner<'_>, source: Source, id: &str) -> Result<String> {
        self.for_caller(owner)?;
        owner.schedule_key(source, id)
    }
    fn add(&self, owner: Owner<'_>, source: Source, schedule: &Schedule) -> Result<bool> {
        let key = self.key(owner, source, &schedule.id)?;
        if schedule.message.len() > 8192 || !nonblank(&schedule.message) {
            return Err(Error::Invalid);
        }
        let schedule = Schedule {
            when: schedule.when.normalized()?,
            ..schedule.clone()
        };
        let json = serde_json::to_string(&schedule).map_err(|_| Error::Invalid)?;
        let partition = if matches!(
            schedule.when,
            Cadence::Cron {
                timezone: Some(_),
                ..
            }
        ) {
            &self.zoned_app
        } else {
            &self.application
        };
        let due = schedule.when.due(None)?.ok_or(Error::Invalid)? as i64;
        if self.db.execute(
            "INSERT INTO ever_zero_schedules (key, app, tenant, principal, source, definition, status, due, ready)
             VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?) ON CONFLICT(key) DO NOTHING",
            params![key, partition, owner.tenant, owner.principal, source.name(), json, due, due])? == 1 {
            return Ok(true);
        }
        let saved: String = self.db.query_row(
            "SELECT definition FROM ever_zero_schedules WHERE key = ?",
            [&key],
            |r| r.get(0),
        )?;
        if saved == json {
            Ok(false)
        } else {
            Err(Error::Conflict)
        }
    }

    fn stop(&self, owner: Owner<'_>, source: Source, id: &str) -> Result<bool> {
        let key = self.key(owner, source, id)?;
        Ok(self.db.execute(
            "UPDATE ever_zero_schedules SET status = 'cancelled', due = NULL, ready = NULL,
            lease = NULL WHERE key = ? AND status IN ('active', 'paused')",
            [key],
        )? == 1)
    }
}

/// A claim is scoped to the connection that made it. Dropping it leaves the work
/// eligible for another worker at lease expiry.
pub struct Lease<'a> {
    worker: &'a SqliteScheduler,
    key: String,
    token: String,
    started: u64,
    delivery: Delivery,
}

impl ScheduleProvider for SqliteScheduler {
    type Control<'a> = Caller<'a>;
    type Lease<'a> = Lease<'a>;
    fn for_caller<'a>(&'a self, owner: Owner<'a>) -> Result<Caller<'a>> {
        if owner.application != self.application
            || !identifier(owner.tenant)
            || !identifier(owner.principal)
        {
            return Err(Error::Invalid);
        }
        Ok(Caller {
            worker: self,
            owner,
        })
    }

    fn declare(&self, owner: Owner<'_>, schedule: &Schedule) -> Result<bool> {
        self.add(owner, Source::Static, schedule)
    }

    fn retire(&self, owner: Owner<'_>, id: &str) -> Result<bool> {
        self.stop(owner, Source::Static, id)
    }

    fn claim_until(&self, now: u64, cutoff: u64) -> Result<Option<Lease<'_>>> {
        let until = instant(instant(now)? + self.options.lease_ms)?;
        let token = Uuid::new_v4().to_string();
        let row = self
            .db
            .query_row(
                "UPDATE ever_zero_schedules SET lease = ?, ready = ?, attempt = attempt + 1
             WHERE key = (SELECT key FROM ever_zero_schedules
               WHERE app IN (?, ?) AND status = 'active' AND ready <= ? ORDER BY ready, key LIMIT 1)
             RETURNING key, tenant, principal, source, definition, due, attempt",
                params![
                    token,
                    until as i64,
                    self.application,
                    self.zoned_app,
                    now.min(cutoff) as i64
                ],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, String>(3)?,
                        row.get::<_, String>(4)?,
                        row.get::<_, i64>(5)?,
                        row.get::<_, i64>(6)?,
                    ))
                },
            )
            .optional()?;
        let Some((key, tenant, principal, source, json, due_at, attempt)) = row else {
            return Ok(None);
        };
        let delivery = Delivery {
            application: self.application.clone(),
            tenant,
            principal,
            schedule: definition(&json)?,
            source: Source::parse(&source)?,
            occurrence_id: digest((&key, due_at))?,
            due_at: nonnegative(due_at)?,
            attempt: nonnegative(attempt)?,
        };
        Ok(Some(Lease {
            worker: self,
            key,
            token,
            started: now,
            delivery,
        }))
    }
}
impl ScheduleLease for Lease<'_> {
    fn delivery(&self) -> &Delivery {
        &self.delivery
    }

    /// Stop making effects on a false result or storage error.
    fn renew(&self, now: u64) -> Result<bool> {
        let until = instant(instant(now)? + self.worker.options.lease_ms)?;
        Ok(self.worker.db.execute(
            "UPDATE ever_zero_schedules SET ready = ? WHERE key = ? AND lease = ? AND ready > ?",
            params![until as i64, self.key, self.token, now as i64],
        )? == 1)
    }

    fn settle(self, now: u64, decision: Dispatch) -> Result<TickResult> {
        let time = instant(now)?.max(self.started);
        let db = &self.worker.db;
        let (count, status) = match decision {
            Dispatch::Retry => {
                let ready = instant(time + self.worker.options.retry_ms)?;
                let updated = db.execute(
                    "UPDATE ever_zero_schedules SET lease = NULL, ready = ? WHERE key = ? AND lease = ? AND ready > ?",
                    params![ready as i64, self.key, self.token, time as i64])?;
                (updated, Outcome::Retry)
            }
            Dispatch::Delivered | Dispatch::Denied => {
                let due = self
                    .delivery
                    .schedule
                    .when
                    .due(Some(time))?
                    .map(|t| t as i64);
                let state = if due.is_none() { "completed" } else { "active" };
                let updated = db.execute(
                    "UPDATE ever_zero_schedules SET lease = NULL, attempt = 0, status = ?, due = ?, ready = ?
                     WHERE key = ? AND lease = ? AND ready > ?",
                    params![state, due, due, self.key, self.token, time as i64])?;
                (
                    updated,
                    if decision == Dispatch::Delivered {
                        Outcome::Delivered
                    } else {
                        Outcome::Denied
                    },
                )
            }
        };
        Ok(TickResult {
            occurrence_id: self.delivery.occurrence_id,
            status: if count == 1 {
                status
            } else {
                Outcome::LeaseLost
            },
        })
    }
}
