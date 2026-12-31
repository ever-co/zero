//! 059 FR-019–021. Content and grants have a separate lifetime from model work.
#![cfg(feature = "session-data")]

use ever_zero_agent::{
    AgentProvider, Error, GenerationFailed, MemoryStore, Runtime, Scope, Turn,
    data::{Access, Receipt, SessionData, Target},
    records::{Entry, MemoryRecords, RecordError, Records, Write, Written},
};
use serde_json::{Value, json};
use std::cell::Cell;

struct Agent;
impl AgentProvider for Agent {
    fn generate(&self, _: Turn<'_>) -> Result<String, GenerationFailed> {
        Ok("Ready".into())
    }
}

fn target(scope: &Scope) -> Target<'_> {
    Target {
        scope,
        session: "report",
        kind: "progress",
        turn: None,
    }
}
fn owner() -> Scope {
    Scope::new("desk", "north", "reader").unwrap()
}
fn runtime(scope: &Scope) -> Runtime<Agent, MemoryStore> {
    let host = Runtime::new(Agent, MemoryStore::default());
    host.open(scope, "report").unwrap();
    host
}

#[test]
fn projects_named_entries_with_signed_in_read_and_write_grants() {
    let scope = owner();
    let host = runtime(&scope);
    let mut store = MemoryRecords::default();
    let reading = Cell::new(false);
    let allowed = |t: Target<'_>, action| {
        t.scope.principal() == "reader" && (action == Access::Write || reading.get())
    };
    let mut feed =
        SessionData::bind(&host, target(&scope), &mut store, &allowed, &|_| true).unwrap();
    assert_eq!(feed.latest(None), Err(Error::Rejected));
    let first = json!({"title":"Building", "ratio": 0.125 });
    assert_eq!(
        feed.emit("a", Some("index"), Some(0), first.clone()),
        Ok(Receipt {
            sequence: 1,
            replayed: false
        })
    );
    feed.emit("b", None, None, Value::Null).unwrap();
    feed.emit("c", Some("index"), Some(1), json!(["Done", true]))
        .unwrap();
    feed.emit("d", None, None, json!("finish")).unwrap();
    assert_eq!(
        feed.emit("a", Some("index"), Some(0), first.clone()),
        Ok(Receipt {
            sequence: 1,
            replayed: true
        })
    );
    assert_eq!(
        feed.emit("a", Some("index"), None, first),
        Err(Error::Conflict)
    );
    assert_eq!(
        feed.emit("late", Some("index"), Some(1), json!(2)),
        Err(Error::Conflict)
    );
    reading.set(true);
    let page = feed.read(0, 2).unwrap();
    assert_eq!((page.cursor, page.tail), (2, 4));
    assert_eq!(page.events[1].value, Value::Null);
    assert_eq!(feed.read(page.cursor, 100).unwrap().events[0].sequence, 3);
    assert_eq!(feed.read(4, 1).unwrap().cursor, 4);
    assert_eq!(feed.read(5, 1), Err(Error::Cursor));
    assert_eq!(feed.read(0, 101), Err(Error::Cursor));
    assert_eq!(feed.latest(Some("missing")).unwrap(), None);
    assert_eq!(feed.latest(Some("index")).unwrap().unwrap().sequence, 3);
    assert_eq!(feed.latest(None).unwrap().unwrap().sequence, 4);
    assert_eq!(
        feed.items()
            .unwrap()
            .iter()
            .map(|i| i.sequence)
            .collect::<Vec<_>>(),
        vec![2, 3, 4]
    );
    host.close(&scope, "report").unwrap();
    assert_eq!(feed.read(0, 10), Err(Error::Unavailable));
}

#[test]
fn rejects_malformed_payloads_and_still_recovers_receipts_at_capacity() {
    let scope = owner();
    let host = runtime(&scope);
    let mut store = MemoryRecords::default();
    let mut feed = SessionData::bind(&host, target(&scope), &mut store, &|_, _| true, &|v| {
        !v.is_boolean()
    })
    .unwrap();
    let mut nested = Value::Null;
    for _ in 0..13 {
        nested = Value::Array(vec![nested]);
    }
    assert_eq!(feed.emit("a", None, None, nested), Err(Error::Limit));
    assert_eq!(
        feed.emit("a", None, None, json!("字".repeat(2800))),
        Err(Error::Limit)
    );
    assert_eq!(feed.emit("a", None, None, json!(true)), Err(Error::Invalid));
    assert_eq!(
        feed.emit("a", None, None, json!(9_007_199_254_740_992_u64)),
        Err(Error::Invalid)
    );
    assert_eq!(
        feed.emit("a", None, Some(0), Value::Null),
        Err(Error::Invalid)
    );
    assert_eq!(
        feed.emit("a", Some("bad name"), None, Value::Null),
        Err(Error::Invalid)
    );
    for n in 0..128 {
        feed.emit(&n.to_string(), None, None, json!(n)).unwrap();
    }
    assert_eq!(feed.emit("full", None, None, json!(0)), Err(Error::Limit));
    assert!(feed.emit("0", None, None, json!(0.0)).unwrap().replayed);
    let key = store.list("session-data:").unwrap().pop().unwrap();
    let stored = store.get(&key).unwrap().unwrap();
    let mut pair: Value = serde_json::from_str(&stored.value).unwrap();
    pair[1][1] = pair[1][0].clone();
    assert!(matches!(
        store.put(Write {
            key: &key,
            expected: Some(&stored.version),
            value: &pair.to_string()
        }),
        Ok(Written::Updated(_))
    ));
    let feed =
        SessionData::bind(&host, target(&scope), &mut store, &|_, _| true, &|_| true).unwrap();
    assert_eq!(feed.items(), Err(Error::Storage));
}

#[test]
fn binds_kind_scope_and_retained_turn_without_leaking_to_another_principal() {
    let scope = owner();
    let second = Scope::new("desk", "north", "guest").unwrap();
    let host = runtime(&scope);
    host.open(&second, "report").unwrap();
    let reply = host.send(&scope, "report", "Prepare", "review").unwrap();
    let turn = Target {
        turn: Some(&reply.receipt),
        ..target(&scope)
    };
    let mut store = MemoryRecords::default();
    for t in [target(&scope), turn] {
        let mut feed = SessionData::bind(&host, t, &mut store, &|_, _| true, &|_| true).unwrap();
        feed.emit("x", None, None, json!("private")).unwrap();
    }
    for t in [
        target(&second),
        Target {
            kind: "other",
            ..target(&scope)
        },
    ] {
        let feed = SessionData::bind(&host, t, &mut store, &|_, _| true, &|_| true).unwrap();
        assert_eq!(feed.latest(None).unwrap(), None);
    }
    host.clear(&scope, "report").unwrap();
    let feed = SessionData::bind(&host, turn, &mut store, &|_, _| true, &|_| true).unwrap();
    assert_eq!(feed.items(), Err(Error::Unavailable));
    let feed =
        SessionData::bind(&host, target(&scope), &mut store, &|_, _| true, &|_| true).unwrap();
    assert_eq!(feed.items().unwrap().len(), 1);
}

struct Interruption<'a> {
    records: MemoryRecords,
    lose_grant: &'a Cell<bool>,
    collide: bool,
}
impl Records for Interruption<'_> {
    fn get(&self, key: &str) -> Result<Option<Entry>, RecordError> {
        self.records.get(key)
    }
    fn batch(&mut self, writes: &[Write<'_>]) -> Result<Vec<Written>, RecordError> {
        if std::mem::take(&mut self.collide) {
            return Ok(vec![Written::Conflict]);
        }
        let result = self.records.batch(writes)?;
        self.lose_grant.set(true);
        Ok(result)
    }
    fn list(&self, _: &str) -> Result<Vec<String>, RecordError> {
        unreachable!()
    }
    fn remove(&mut self, _: &str) -> Result<(), RecordError> {
        unreachable!()
    }
    fn remove_prefix(&mut self, _: &str) -> Result<(), RecordError> {
        unreachable!()
    }
}
#[test]
fn retries_a_conflict_but_rechecks_permission_before_disclosing_the_receipt() {
    let scope = owner();
    let host = runtime(&scope);
    let lost = Cell::new(false);
    let mut store = Interruption {
        records: MemoryRecords::default(),
        lose_grant: &lost,
        collide: true,
    };
    let permit = |_: Target<'_>, _| !lost.get();
    let mut feed =
        SessionData::bind(&host, target(&scope), &mut store, &permit, &|_| true).unwrap();
    assert_eq!(feed.emit("a", None, None, json!(1)), Err(Error::Rejected));
    assert_eq!(feed.latest(None), Err(Error::Rejected));
    lost.set(false);
    assert!(feed.emit("a", None, None, json!(1)).unwrap().replayed);
    assert_eq!(feed.read(0, 50).unwrap().tail, 1);
}
