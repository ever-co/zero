//! 058 FR-004, 059 FR-001. Optional action receipt adapter shared with TypeScript.
//! Authenticate and validate every request before entering the ledger.
use rusqlite::{Connection, OpenFlags, OptionalExtension, TransactionBehavior, params};
use sha2::{Digest, Sha256};
use std::fmt::{self, Write};
use std::path::Path;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use uuid::Uuid;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum LedgerError {
    Invalid,
    Storage,
}
impl fmt::Display for LedgerError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::Invalid => "invalid action receipt",
            Self::Storage => "action storage unavailable",
        })
    }
}
impl std::error::Error for LedgerError {}
impl From<rusqlite::Error> for LedgerError {
    fn from(_: rusqlite::Error) -> Self {
        Self::Storage
    }
}
type Result<T> = std::result::Result<T, LedgerError>;

pub(crate) fn digest(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(64);
    for b in Sha256::digest(bytes) {
        write!(out, "{b:02x}").expect("write to string");
    }
    out
}

/// The tuple and raw request bytes must match the other worker exactly.
pub struct ActionKey {
    scope: String,
    fingerprint: String,
}

impl ActionKey {
    pub(crate) fn from_receipt(scope: &str, fingerprint: &str) -> Self {
        Self {
            scope: digest(scope.as_bytes()),
            fingerprint: digest(fingerprint.as_bytes()),
        }
    }
    pub fn new(
        endpoint: &str,
        action: &str,
        tenant: &str,
        principal: &str,
        key: &str,
        body: &[u8],
    ) -> Result<Self> {
        Self::build([endpoint, action, tenant, principal, key], body, None)
    }

    /// The binding identifies a server-selected session and provider. Rotate on either change.
    /// Return the scoped idempotency key to pass to the conversation provider on first execution.
    pub fn conversation(
        endpoint: &str,
        action: &str,
        tenant: &str,
        principal: &str,
        key: &str,
        binding: &str,
        body: &[u8],
    ) -> Result<(Self, String)> {
        if binding.trim().is_empty() || binding.encode_utf16().count() > 256 {
            return Err(LedgerError::Invalid);
        }
        let id = Self::build(
            [endpoint, action, tenant, principal, key],
            body,
            Some(binding),
        )?;
        let delivery = serde_json::to_vec(&[endpoint, action, binding, tenant, principal, key])
            .map_err(|_| LedgerError::Invalid)?;
        Ok((id, digest(&delivery)))
    }

    fn build(tuple: [&str; 5], body: &[u8], binding: Option<&str>) -> Result<Self> {
        if tuple.iter().any(|v| v.trim().is_empty()) {
            return Err(LedgerError::Invalid);
        }
        let mut scope = serde_json::to_string(&tuple).map_err(|_| LedgerError::Invalid)?;
        if let Some(binding) = binding {
            scope = serde_json::to_string(&[binding, &scope]).map_err(|_| LedgerError::Invalid)?;
        }
        Ok(Self {
            scope: digest(scope.as_bytes()),
            fingerprint: digest(digest(body).as_bytes()),
        })
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ActionResponse {
    pub status: u16,
    pub body: String,
}
impl ActionResponse {
    fn valid(&self) -> bool {
        (200..=599).contains(&self.status)
            && !matches!(self.status, 204 | 205 | 304)
            && self.body.len() <= 65_536
            && !self.body.contains('\0')
    }
    fn failure(status: u16, error: &'static str) -> Self {
        Self {
            status,
            body: serde_json::json!({"error":error}).to_string(),
        }
    }
}
pub struct Mutation {
    pub response: ActionResponse,
    pub invalidate: bool,
}

#[derive(Debug, Clone, Eq, PartialEq)]
pub struct Reservation {
    pub id: String,
    pub started_at: i64,
}

#[derive(Clone, Copy)]
pub struct Limits {
    pub capacity: u32,
    pub retention_ms: u32,
    pub lease_ms: u32,
}
impl Default for Limits {
    fn default() -> Self {
        Self {
            capacity: 256,
            retention_ms: 900_000,
            lease_ms: 60_000,
        }
    }
}

enum Admission {
    Reply(ActionResponse),
    Mutate(String),
    Invalidate(String, ActionResponse),
}

pub struct SqliteActionLedger {
    db: Connection,
    limits: Limits,
}

impl SqliteActionLedger {
    pub fn open(path: impl AsRef<Path>, limits: Limits) -> Result<Self> {
        let path = path.as_ref();
        if path.as_os_str().is_empty()
            || path == Path::new(":memory:")
            || path
                .as_os_str()
                .as_encoded_bytes()
                .get(..5)
                .is_some_and(|p| p.eq_ignore_ascii_case(b"file:"))
            || [limits.capacity, limits.retention_ms, limits.lease_ms]
                .iter()
                .any(|&n| n == 0 || n > i32::MAX as u32)
        {
            return Err(LedgerError::Invalid);
        }
        let db = Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE,
        )?;
        db.busy_timeout(Duration::from_secs(5))?;
        db.execute_batch("PRAGMA synchronous=FULL;
            CREATE TABLE IF NOT EXISTS ever_zero_action_receipts (
                scope TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, token TEXT, stamp INTEGER NOT NULL,
                phase TEXT NOT NULL CHECK (phase IN ('mutating', 'invalidating', 'settled')),
                status INTEGER, body TEXT
            ) STRICT, WITHOUT ROWID;
            CREATE INDEX IF NOT EXISTS ever_zero_action_expiry ON ever_zero_action_receipts(phase,stamp);")?;
        Ok(Self { db, limits })
    }

    fn clock() -> Result<i64> {
        let n = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| LedgerError::Storage)?
            .as_millis();
        if n > 9_007_199_254_740_991 - i32::MAX as u128 {
            return Err(LedgerError::Storage);
        }
        Ok(n as i64)
    }

    fn reserve(&mut self, key: &ActionKey) -> Result<Admission> {
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let now = Self::clock()?;
        tx.execute(
            "DELETE FROM ever_zero_action_receipts WHERE phase='settled' AND stamp<=?",
            [now],
        )?;
        let row = tx
            .query_row(
                "SELECT fingerprint,phase,status,body FROM ever_zero_action_receipts WHERE scope=?",
                [&key.scope],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, Option<u16>>(2)?,
                        r.get::<_, Option<String>>(3)?,
                    ))
                },
            )
            .optional()?;
        let result = if let Some((fingerprint, phase, status, body)) = row {
            if fingerprint != key.fingerprint {
                Admission::Reply(ActionResponse::failure(409, "idempotency-conflict"))
            } else if phase == "mutating" {
                Admission::Reply(ActionResponse::failure(503, "mutation-pending"))
            } else {
                let response = ActionResponse {
                    status: status.ok_or(LedgerError::Storage)?,
                    body: body.ok_or(LedgerError::Storage)?,
                };
                if !response.valid() {
                    return Err(LedgerError::Storage);
                }
                if phase == "settled" {
                    Admission::Reply(response)
                } else {
                    let token = Uuid::new_v4().to_string();
                    let deadline = now + i64::from(self.limits.lease_ms);
                    if tx.execute("UPDATE ever_zero_action_receipts SET token=?,stamp=? WHERE scope=? AND phase='invalidating' AND stamp<=?",
                        params![token,deadline,key.scope,now])?==1{
                        Admission::Invalidate(token,response)
                    }else{
                        Admission::Reply(ActionResponse::failure(503,"invalidation-pending"))
                    }
                }
            }
        } else if tx.query_row(
            "SELECT count(*) FROM ever_zero_action_receipts",
            [],
            |row| row.get::<_, i64>(0),
        )? >= i64::from(self.limits.capacity)
        {
            Admission::Reply(ActionResponse::failure(503, "receipt-capacity"))
        } else {
            let token = Uuid::new_v4().to_string();
            tx.execute("INSERT INTO ever_zero_action_receipts (scope,fingerprint,token,stamp,phase) VALUES (?,?,?,?,'mutating')",
                params![key.scope,key.fingerprint,token,now])?;
            Admission::Mutate(token)
        };
        tx.commit()?;
        Ok(result)
    }

    /// A mutation returning None is indeterminate. Never retry it automatically.
    /// The invalidation callback must be idempotent and return true on success.
    pub fn run(
        &mut self,
        key: &ActionKey,
        mutate: impl FnOnce() -> Option<Mutation>,
        invalidate: impl FnOnce() -> bool,
    ) -> Result<ActionResponse> {
        let (token, response) = match self.reserve(key)? {
            Admission::Reply(response) => return Ok(response),
            Admission::Invalidate(token, response) => (token, response),
            Admission::Mutate(token) => {
                let outcome = mutate()
                    .filter(|m| m.response.valid())
                    .unwrap_or_else(|| Mutation {
                        response: ActionResponse::failure(500, "mutation-indeterminate"),
                        invalidate: true,
                    });
                let (phase, lease, delay) = if outcome.invalidate {
                    ("invalidating", Some(&token), self.limits.lease_ms)
                } else {
                    ("settled", None, self.limits.retention_ms)
                };
                let reply = outcome.response;
                if self.db.execute(
                    "UPDATE ever_zero_action_receipts SET phase=?,token=?,stamp=?,status=?,body=?
                    WHERE scope=? AND phase='mutating' AND token=?",
                    params![
                        phase,
                        lease,
                        Self::clock()? + i64::from(delay),
                        reply.status,
                        reply.body,
                        key.scope,
                        token
                    ],
                )? != 1
                {
                    return Ok(ActionResponse::failure(503, "reservation-lost"));
                }
                if !outcome.invalidate {
                    return Ok(reply);
                }
                (token, reply)
            }
        };
        if !invalidate() {
            self.db.execute("UPDATE ever_zero_action_receipts SET token=NULL,stamp=0 WHERE scope=? AND phase='invalidating' AND token=?",
                params![key.scope,token])?;
            return Ok(ActionResponse::failure(503, "invalidation-pending"));
        }
        let now = Self::clock()?;
        if self.db.execute(
            "UPDATE ever_zero_action_receipts SET phase='settled',token=NULL,stamp=?
            WHERE scope=? AND phase='invalidating' AND token=? AND stamp>?",
            params![
                now + i64::from(self.limits.retention_ms),
                key.scope,
                token,
                now
            ],
        )? != 1
        {
            return Ok(ActionResponse::failure(503, "invalidation-pending"));
        }
        Ok(response)
    }

    /// Privileged host operation. Never return the reservation to a client.
    pub fn inspect(&self, key: &ActionKey) -> Result<Option<Reservation>> {
        Ok(self.db.query_row("SELECT token,stamp FROM ever_zero_action_receipts WHERE scope=? AND fingerprint=? AND phase='mutating'",
            params![key.scope,key.fingerprint],|row|Ok(Reservation{id:row.get(0)?,started_at:row.get(1)?})).optional()?)
    }

    /// Call only after stopping the writer and independently checking its effect.
    pub fn reconcile(
        &self,
        key: &ActionKey,
        expected: &Reservation,
        verified: Option<ActionResponse>,
    ) -> Result<bool> {
        let reply =
            verified.unwrap_or_else(|| ActionResponse::failure(500, "mutation-indeterminate"));
        if !reply.valid() {
            return Err(LedgerError::Invalid);
        }
        Ok(self.db.execute("UPDATE ever_zero_action_receipts SET phase='invalidating', token=NULL,stamp=0,status=?,body=?
            WHERE scope=? AND fingerprint=? AND phase='mutating' AND token=? AND stamp=?",
            params![reply.status,reply.body,key.scope,key.fingerprint,expected.id,expected.started_at])?==1)
    }
}
