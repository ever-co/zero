//! 059 FR-014–015. The feed and session advance in one immediate transaction.
use super::{Connection, Error, SessionRecord, SqliteStore, params};
use crate::{
    Scope,
    events::{EventKind, EventPage, SessionEvent, SessionEventSource},
    interaction::now_ms,
    store::State,
};

const MAX_SAFE: i64 = 9_007_199_254_740_991;

pub(super) fn prepare(db: &Connection) -> Result<(), Error> {
    db.execute_batch(include_str!("events.sql"))
        .map_err(|_| Error::Storage)
}

pub(super) fn advance(
    db: &Connection,
    key: &[u8; 32],
    expected: i64,
    revision: i64,
    row: &SessionRecord,
) -> Result<bool, Error> {
    let last = row.turns.last();
    let phase = if row.ended {
        "closed"
    } else {
        match last.map(|turn| &turn.state) {
            None => "empty",
            Some(State::Running) => "running",
            Some(State::Waiting(_)) => "waiting",
            Some(State::Completed(_)) => "completed",
            Some(State::Failed) => "failed",
            Some(State::Cancelled) => "cancelled",
            Some(State::Forgotten) => "forgotten",
        }
    };
    let turns = row.turns.len() as i64;
    let pruned = row
        .turns
        .iter()
        .filter(|turn| matches!(turn.state, State::Forgotten))
        .count() as i64;
    let edits = last
        .and_then(|turn| turn.steering.as_ref())
        .map_or(0, |draft| draft.edits.len()) as i64;
    let expires = row.expires_at_ms.map_or(MAX_SAFE, |n| n as i64);
    if expires <= now_ms()? as i64 {
        return Err(Error::Unavailable);
    }
    let sql = if expected == 0 {
        "INSERT INTO zero_session_heads_v1 (key,revision,expires,turns,phase,edits,pruned)
         VALUES (?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(key) DO NOTHING"
    } else {
        "UPDATE zero_session_heads_v1 SET revision=?2,expires=?3,turns=?4,phase=?5,edits=?6,pruned=?7
         WHERE key=?1 AND revision=?2-1"
    };
    Ok(db
        .execute(
            sql,
            params![
                key.as_slice(),
                revision,
                expires,
                turns,
                phase,
                edits,
                pruned
            ],
        )
        .map_err(|_| Error::Storage)?
        == 1)
}

fn positive(value: i64) -> Result<u64, Error> {
    if (1..=MAX_SAFE).contains(&value) {
        Ok(value as u64)
    } else {
        Err(Error::Storage)
    }
}

impl SessionEventSource for SqliteStore {
    fn read_events(
        &self,
        scope: &Scope,
        session: &str,
        after: u64,
        limit: u32,
    ) -> Result<EventPage, Error> {
        if !self.journaled {
            return Err(Error::Unavailable);
        }
        if after > MAX_SAFE as u64 || !(1..=100).contains(&limit) {
            return Err(Error::Cursor);
        }
        let key = scope.key(session)?;
        let db = self.db.lock().map_err(|_| Error::Storage)?;
        let mut query = db.prepare(
            "SELECT h.tail,h.expires,h.revision,e.seq,e.revision,e.kind,e.turn
             FROM zero_session_heads_v1 h JOIN ever_zero_agent_sessions_v1 s ON h.key=s.key AND h.revision=s.revision
             LEFT JOIN zero_session_events_v1 e ON h.key=e.key AND e.seq>?1
             WHERE h.key=?2 ORDER BY e.seq LIMIT ?3"
        ).map_err(|_| Error::Storage)?;
        let rows = query
            .query_map(params![after as i64, key.as_slice(), limit], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, i64>(2)?,
                    row.get::<_, Option<i64>>(3)?,
                    row.get::<_, Option<i64>>(4)?,
                    row.get::<_, Option<String>>(5)?,
                    row.get::<_, Option<u32>>(6)?,
                ))
            })
            .map_err(|_| Error::Storage)?;
        let mut events = Vec::new();
        let mut last_revision = 1;
        let mut tail = None;
        for result in rows {
            let (end, expires, current, seq, revision, kind, turn) =
                result.map_err(|_| Error::Storage)?;
            if positive(expires)? <= now_ms()? {
                return Err(Error::Unavailable);
            }
            tail = Some(positive(end)?);
            let Some(sequence) = seq else {
                break;
            };
            let sequence = positive(sequence)?;
            let revision = positive(revision.ok_or(Error::Storage)?)?;
            let kind = EventKind::parse(&kind.ok_or(Error::Storage)?)?;
            let scoped = !matches!(
                kind,
                EventKind::SessionOpened | EventKind::SessionClosed | EventKind::HistoryPruned
            );
            if sequence != after + events.len() as u64 + 1
                || !(last_revision..=positive(current)?).contains(&revision)
                || turn.is_some() != scoped
                || turn.is_some_and(|n| !(1..=100).contains(&n))
            {
                return Err(Error::Storage);
            }
            events.push(SessionEvent {
                sequence,
                revision,
                kind,
                turn,
            });
            last_revision = revision;
        }
        let tail = tail.ok_or(Error::Unavailable)?;
        if after > tail {
            return Err(Error::Cursor);
        }
        if events.len() as u64 != (tail - after).min(u64::from(limit)) {
            return Err(Error::Storage);
        }
        Ok(EventPage {
            cursor: after + events.len() as u64,
            events,
            tail,
        })
    }
}
