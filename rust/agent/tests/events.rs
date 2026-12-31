//! 059 FR-014–016. Transactional session events and leased subscriber processing.
#![cfg(feature = "sqlite")]

use ever_zero_agent::{
    AgentProvider, Answer, Error, GenerationFailed, InputKind, InputRequest, Interaction,
    InteractionContext, InteractionPolicy, Runtime, Scope, SqliteStore, Status, Turn,
    events::{EventKind, HookDecision, HookResult, SessionEventSource, SessionHook},
    records::{Records, SqliteRecords, Write},
};
use rusqlite::Connection;
use std::{cell::Cell, path::Path};

const SESSION: &str = "loan";

fn owner() -> Scope {
    Scope::new("desk \"東\"", "north", "reader 📘").unwrap()
}
struct Agent;
impl AgentProvider for Agent {
    fn generate(&self, turn: Turn<'_>) -> Result<String, GenerationFailed> {
        if turn.message == "fail" {
            return Err(GenerationFailed);
        }
        Ok("private answer".into())
    }
}
struct Gate;
impl InteractionPolicy for Gate {
    fn request(&self, _: &InteractionContext<'_>) -> Result<Option<InputRequest>, Error> {
        Ok(Some(InputRequest {
            prompt: "private".into(),
            kind: InputKind::Approval,
        }))
    }
    fn validate(&self, _: &InteractionContext<'_>, _: &Interaction, _: &Answer<'_>) -> bool {
        true
    }
}

fn feed(file: &Path) -> SqliteStore {
    SqliteStore::open_journaled(file).unwrap()
}

fn subscriber(file: &Path) -> SqliteRecords {
    SqliteRecords::new(Connection::open(file).unwrap(), "subscribers").unwrap()
}

#[test]
fn reset_close_and_replay_produce_a_private_ordered_feed() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("shared.db");
    let writer = Runtime::new(Agent, feed(&file));
    let scope = owner();
    let reader = feed(&file);
    writer.open(&scope, SESSION).unwrap();
    let send = || writer.send(&scope, SESSION, "book", "first").unwrap();
    assert_eq!(send().receipt, send().receipt);
    assert_eq!(
        writer
            .send(&scope, SESSION, "fail", "second")
            .unwrap()
            .status,
        Status::Failed
    );
    writer.clear(&scope, SESSION).unwrap();
    writer.clear(&scope, SESSION).unwrap();
    writer.close(&scope, SESSION).unwrap();
    let page = reader.read_events(&scope, SESSION, 0, 3).unwrap();
    assert_eq!(page.tail, 7);
    assert_eq!(page.cursor, 3);
    assert_eq!(page.events[0].kind, EventKind::SessionOpened);
    assert_eq!(page.events[1].turn, Some(1));
    assert_eq!(page.events[1].kind, EventKind::TurnAccepted);
    assert_eq!(page.events[2].kind, EventKind::TurnCompleted);
    let rest = reader
        .read_events(&scope, SESSION, page.cursor, 100)
        .unwrap();
    let types: Vec<_> = rest
        .events
        .iter()
        .map(|event| event.kind.as_str())
        .collect();
    assert_eq!(
        types,
        [
            "turn.accepted",
            "turn.failed",
            "history.pruned",
            "session.closed"
        ]
    );
    assert_eq!(rest.events[1].turn, Some(2));
    assert_eq!(rest.events[3].revision, 8);
    assert_eq!(
        reader
            .read_events(&scope, SESSION, 7, 1)
            .unwrap()
            .events
            .len(),
        0
    );
    assert_eq!(
        reader.read_events(&scope, SESSION, 8, 1),
        Err(Error::Cursor)
    );
    assert_eq!(
        reader.read_events(&scope, SESSION, 0, 101),
        Err(Error::Cursor)
    );
    let other = Scope::new(scope.application(), "south", scope.principal()).unwrap();
    assert_eq!(
        reader.read_events(&other, SESSION, 0, 1),
        Err(Error::Unavailable)
    );
}

#[test]
fn prevents_gaps_and_rolls_back_both_sides_of_an_interrupted_commit() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("shared.db");
    let writer = Runtime::new(Agent, feed(&file));
    let plain = Runtime::new(Agent, SqliteStore::open_shared(&file).unwrap());
    let scope = owner();
    writer.open(&scope, SESSION).unwrap();
    assert!(matches!(
        plain.send(&scope, SESSION, "bypass", "a"),
        Err(Error::Storage)
    ));
    plain.open(&scope, "other").unwrap();
    assert!(matches!(
        writer.inspect(&scope, "other"),
        Err(Error::Unavailable)
    ));
    assert_eq!(
        plain.send(&scope, "other", "x", "a").unwrap().status,
        Status::Completed
    );
    let db = Connection::open(&file).unwrap();
    db.execute_batch(
        "CREATE TRIGGER refuse_test BEFORE UPDATE ON ever_zero_agent_sessions_v1
        BEGIN SELECT RAISE(ABORT, 'fixture diagnostic'); END;",
    )
    .unwrap();
    assert!(matches!(
        writer.send(&scope, SESSION, "book", "one"),
        Err(Error::Storage)
    ));
    let reader = feed(&file);
    assert_eq!(reader.read_events(&scope, SESSION, 0, 1).unwrap().tail, 1);
    assert!(
        writer
            .receipt_for(&scope, SESSION, "one")
            .unwrap()
            .is_none()
    );
    assert_eq!(
        reader.read_events(&scope, "other", 0, 1),
        Err(Error::Unavailable)
    );
}

#[test]
fn revocation_and_corrupt_checkpoints_never_skip_an_occurrence() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("shared.db");
    let writer = Runtime::new(Agent, feed(&file));
    let scope = owner();
    writer.open(&scope, SESSION).unwrap();
    let source = feed(&file);
    let hook = SessionHook {
        scope: &scope,
        session: SESSION,
        name: "audit",
    };
    let mut records = subscriber(&file);
    let allowed = Cell::new(false);
    assert_eq!(
        hook.poll(&source, &mut records, |_| allowed.get(), |_, _| panic!()),
        Err(Error::Rejected)
    );
    assert!(records.list("").unwrap().is_empty());
    allowed.set(true);
    let mut first = String::new();
    assert_eq!(
        hook.poll(
            &source,
            &mut records,
            |_| allowed.get(),
            |_, key| {
                first = key.into();
                allowed.set(false);
                HookDecision::Ack
            }
        ),
        Err(Error::Rejected)
    );
    assert_eq!(
        hook.poll(&source, &mut records, |_| true, |_, _| panic!()),
        Ok(HookResult::Busy)
    );
    expire_claim(&file);
    assert_eq!(
        hook.poll(
            &source,
            &mut records,
            |_| true,
            |_, key| {
                assert_eq!(key, first);
                HookDecision::Ack
            }
        ),
        Ok(HookResult::Ack)
    );
    let key = records.list("").unwrap().pop().unwrap();
    let version = records.get(&key).unwrap().unwrap().version;
    records
        .put(Write {
            key: &key,
            expected: Some(&version),
            value: "invalid",
        })
        .unwrap();
    assert_eq!(
        hook.poll(&source, &mut records, |_| true, |_, _| panic!()),
        Err(Error::Storage)
    );
}

fn expire_claim(file: &Path) {
    // Advance the abandoned lease without waiting 30 seconds. Preserve cursor and token.
    let db = Connection::open(file).unwrap();
    assert_eq!(
        db.execute(
            "UPDATE zero_record_v1 SET value =
        substr(value,1,instr(value,':')) || '1:' || substr(value,-32)
        WHERE scope = 'subscribers'",
            []
        )
        .unwrap(),
        1
    );
}

#[test]
#[ignore = "requires Node, tsx and the built native package"]
fn resume_across_process_loss_and_language_changes() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("shared.db");
    let node = |mode: &str| {
        let output = std::process::Command::new("node")
            .current_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/../.."))
            .args(["--import", "tsx"])
            .arg(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../../packages/plugins/runtime-native/test/event-worker.mjs"
            ))
            .arg(&file)
            .arg(mode)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8(output.stdout).unwrap()
    };
    node("open");
    let scope = owner();
    {
        let host = Runtime::new(Agent, feed(&file))
            .with_interactions("review", 120_000, Gate)
            .unwrap();
        let pending = host.pending(&scope, SESSION).unwrap().unwrap();
        let answer = || {
            host.respond(&scope, SESSION, &pending.id, Answer::Option("approve"))
                .unwrap()
        };
        assert_eq!(answer().status, Status::Completed);
        assert_eq!(answer().status, Status::Completed);
    }
    node("finish");
    let source = feed(&file);
    let mut records = subscriber(&file);
    let hook = SessionHook {
        scope: &scope,
        session: SESSION,
        name: "audit",
    };
    assert_eq!(
        hook.poll(
            &source,
            &mut records,
            |_| true,
            |event, _| {
                assert_eq!(event.kind, EventKind::SessionOpened);
                HookDecision::Ack
            }
        ),
        Ok(HookResult::Ack)
    );
    let lost = node("lost");
    assert_eq!(lost.len(), 64);
    assert_eq!(
        hook.poll(&source, &mut records, |_| true, |_, _| panic!()),
        Ok(HookResult::Busy)
    );
    expire_claim(&file);
    assert_eq!(
        hook.poll(
            &source,
            &mut records,
            |_| true,
            |event, key| {
                assert_eq!(event.sequence, 2);
                assert_eq!(key, lost);
                HookDecision::Ack
            }
        ),
        Ok(HookResult::Ack)
    );
    let mut attempt = String::new();
    assert_eq!(
        hook.poll(
            &source,
            &mut records,
            |_| true,
            |event, key| {
                assert_eq!(event.kind, EventKind::InputRequested);
                attempt = key.into();
                HookDecision::Retry
            }
        ),
        Ok(HookResult::Retry)
    );
    assert_eq!(node("ack"), attempt);
    for kind in [
        EventKind::InputClosed,
        EventKind::TurnCompleted,
        EventKind::HistoryPruned,
        EventKind::SessionClosed,
    ] {
        assert_eq!(
            hook.poll(
                &source,
                &mut records,
                |_| true,
                |event, _| {
                    assert_eq!(event.kind, kind);
                    HookDecision::Ack
                }
            ),
            Ok(HookResult::Ack)
        );
    }
    node("idle");
}
