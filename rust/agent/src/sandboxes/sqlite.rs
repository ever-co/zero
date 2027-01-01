//! Short SQLite claims. Never run a provider operation inside a transaction.
use super::*;
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use std::time::{SystemTime, UNIX_EPOCH};

pub struct SqlitePlacements(Connection);

struct Row {
    backend: String,
    generation: String,
    template: Option<String>,
    machine: Option<String>,
    phase: String,
    claim: Option<String>,
    until: i64,
}

fn now() -> Result<i64, Failure> {
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| Failure::Unavailable)?
        .as_millis();
    i64::try_from(ms).map_err(|_| Failure::Unavailable)
}

fn load(db: &Connection, slot: &str) -> Result<Option<Row>, Failure> {
    let row = db.query_row("SELECT backend,generation,template,machine,phase,claim,until FROM zero_sandbox_v1 WHERE slot=?",
        [slot], |r| Ok(Row {backend:r.get(0)?,generation:r.get(1)?,template:r.get(2)?,machine:r.get(3)?,phase:r.get(4)?,claim:r.get(5)?,until:r.get(6)?}))
        .optional().map_err(|_|Failure::Unavailable)?;
    if let Some(r) = &row
        && (!provider(&r.backend)
            || !generation(&r.generation)
            || r.template.as_deref().is_some_and(|s| !field(s))
            || r.machine.as_deref().is_some_and(|s| !field(s))
            || !matches!(
                r.phase.as_str(),
                "opening" | "ready" | "paused" | "ending" | "gone" | "ended"
            )
            || (r.machine.is_none() && matches!(r.phase.as_str(), "ready" | "paused"))
            || (r.phase == "opening" && r.machine.is_some())
            || r.claim.as_deref().is_some_and(|c| !generation(c))
            || r.claim.is_none() != (r.until == 0)
            || !(0..=9_007_199_254_740_991).contains(&r.until))
    {
        return Err(Failure::Unavailable);
    }
    Ok(row)
}

impl SqlitePlacements {
    /// Use a private, lock-capable database shared by the installation's workers.
    pub fn new(db: Connection) -> Result<Self, Failure> {
        db.execute_batch(
            "CREATE TABLE IF NOT EXISTS zero_sandbox_v1 (
            slot TEXT PRIMARY KEY, backend TEXT NOT NULL, generation TEXT NOT NULL,
            template TEXT, machine TEXT, phase TEXT NOT NULL, claim TEXT, until INTEGER NOT NULL
        ) STRICT",
        )
        .map_err(|_| Failure::Unavailable)?;
        Ok(Self(db))
    }
}

impl Journal for SqlitePlacements {
    fn begin(
        &mut self,
        owner: &Owner<'_>,
        backend: &str,
        request: Request<'_>,
        lease_ms: u32,
    ) -> Result<Option<Claim>, Failure> {
        request.validate(backend, lease_ms)?;
        let slot = owner.slot()?;
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| Failure::Unavailable)?;
        let now = now()?;
        let row = load(&tx, &slot)?;
        if let Request::Resume(id) | Request::Idle(Some(id)) | Request::End(Some(id)) = request
            && row.as_ref().ok_or(Failure::Unavailable)?.generation != id
        {
            return Err(Failure::Stale);
        }
        if row.as_ref().is_some_and(|r| r.until > now) {
            return Err(Failure::Busy);
        }
        let (row, job) =
            if let Some(row) = row.filter(|r| !matches!(r.phase.as_str(), "gone" | "ended")) {
                if row.backend != backend {
                    return Err(Failure::Policy);
                }
                let job = match request {
                    Request::End(_) => Job::End,
                    _ if row.phase == "ending" => return Err(Failure::Uncertain),
                    Request::Idle(_) if row.phase == "paused" => return Ok(None),
                    Request::Idle(_) if row.phase == "opening" => return Err(Failure::Uncertain),
                    Request::Idle(_) => Job::Pause,
                    _ if row.phase == "opening" => Job::Recover,
                    _ => Job::Attach,
                };
                (row, job)
            } else {
                match request {
                    Request::Start(template) => (
                        Row {
                            backend: backend.into(),
                            generation: Uuid::new_v4().to_string(),
                            template: template.map(str::to_owned),
                            machine: None,
                            phase: "opening".into(),
                            claim: None,
                            until: 0,
                        },
                        Job::Create,
                    ),
                    Request::Resume(_) => return Err(Failure::Gone),
                    _ => return Ok(None),
                }
            };
        let phase = match job {
            Job::End => "ending",
            // An interrupted attach could already have woken the machine.
            Job::Attach => "ready",
            _ => &row.phase,
        };
        let claim = Uuid::new_v4().to_string();
        let until = now + i64::from(lease_ms);
        tx.execute("INSERT INTO zero_sandbox_v1(slot,backend,generation,template,machine,phase,claim,until)
            VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(slot) DO UPDATE SET backend=excluded.backend,
            generation=excluded.generation, template=excluded.template, machine=excluded.machine,
            phase=excluded.phase, claim=excluded.claim, until=excluded.until",
            params![slot,backend,row.generation,row.template,row.machine,phase,claim,until]).map_err(|_|Failure::Unavailable)?;
        tx.commit().map_err(|_| Failure::Unavailable)?;
        Ok(Some(Claim {
            job,
            slot,
            backend: backend.into(),
            generation: row.generation,
            template: row.template,
            machine: row.machine,
            claim,
            until,
        }))
    }

    fn finish(&mut self, work: &Claim, result: Commit<'_>) -> Result<(), Failure> {
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| Failure::Unavailable)?;
        let row = load(&tx, &work.slot)?.ok_or(Failure::Stale)?;
        if row.claim.as_deref() != Some(&work.claim)
            || row.generation != work.generation
            || row.until <= now()?
            || row.backend != work.backend
            || row.until != work.until
            || row.template != work.template
            || row.machine != work.machine
        {
            return Err(Failure::Stale);
        }
        if !matches!(
            (row.phase.as_str(), work.job),
            ("ending", Job::End)
                | ("opening", Job::Create | Job::Recover)
                | ("ready", Job::Pause | Job::Attach)
        ) {
            return Err(Failure::Invalid);
        }
        let machine = row.machine.as_deref();
        let (phase, id) = match (work.job, result) {
            (_, Commit::Failed) => (row.phase.as_str(), machine),
            (Job::End, Commit::Ended) => ("ended", None),
            (Job::Pause, Commit::Paused) => ("paused", machine),
            (job, Commit::Gone) if job != Job::End && machine.is_some() => ("gone", None),
            (Job::Create | Job::Recover | Job::Attach, Commit::Ready(id))
                if field(id) && machine.is_none_or(|m| m == id) =>
            {
                ("ready", Some(id))
            }
            _ => return Err(Failure::Invalid),
        };
        tx.execute(
            "UPDATE zero_sandbox_v1 SET machine=?,phase=?,claim=NULL,until=0 WHERE slot=?",
            params![id, phase, work.slot],
        )
        .map_err(|_| Failure::Unavailable)?;
        tx.commit().map_err(|_| Failure::Unavailable)
    }
}
