use ever_zero_agent::{
    Error, ExtractiveAgent, GenerationFailed, MemoryStore, Runtime, Scope, Status, Turn,
};
use std::sync::atomic::{AtomicUsize, Ordering};

fn owner() -> Scope {
    Scope::new("app", "org", "member").unwrap()
}

#[test]
fn local_provider_extracts_a_sentence_and_reports_missing_evidence() {
    let provider = ExtractiveAgent::new(["Doors open at eight. The reading room opens at nine."]);
    let runtime = Runtime::new(provider, MemoryStore::default());
    let owner = owner();
    runtime.open(&owner, "s").unwrap();
    let reply = runtime
        .send(&owner, "s", "When does the reading room open?", "1")
        .unwrap();
    assert_eq!(
        reply.text.as_deref(),
        Some("The reading room opens at nine.")
    );
    let next = runtime.send(&owner, "s", "Currency?", "2").unwrap();
    assert_eq!(next.text.as_deref(), Some("No matching passage."));
}

#[test]
fn a_new_provider_keeps_the_same_store_without_replaying_old_work() {
    let owner = owner();
    let store = MemoryStore::default();
    let first = Runtime::new(|_: Turn<'_>| Ok("one".to_owned()), store.clone());
    first.open(&owner, "s").unwrap();
    let original = first.send(&owner, "s", "hello", "one").unwrap();
    drop(first);
    let next = Runtime::new(
        |turn: Turn<'_>| {
            assert_eq!(turn.history.len(), 1);
            Ok("two".to_owned())
        },
        store,
    );
    assert_eq!(next.send(&owner, "s", "hello", "one").unwrap(), original);
    assert_eq!(
        next.send(&owner, "s", "again", "two")
            .unwrap()
            .text
            .as_deref(),
        Some("two")
    );
}

#[test]
fn only_recent_successful_exchanges_are_in_context_and_clear_keeps_the_cursor() {
    let runtime = Runtime::new(
        |turn: Turn<'_>| {
            if turn.message == "failed" {
                return Err(GenerationFailed);
            }
            if turn.message == "check" {
                assert_eq!(turn.history.len(), 8);
                assert_eq!(turn.history[0].message, "2");
                assert_eq!(turn.history[7].reply.text.as_deref(), Some("answer 9"));
            }
            if turn.message == "fresh" {
                assert!(turn.history.is_empty());
            }
            Ok(format!("answer {}", turn.message))
        },
        MemoryStore::default(),
    );
    let owner = owner();
    runtime.open(&owner, "s").unwrap();
    for index in 0..10 {
        let value = index.to_string();
        runtime.send(&owner, "s", &value, &value).unwrap();
    }
    runtime.send(&owner, "s", "failed", "error").unwrap();
    runtime.send(&owner, "s", "check", "check").unwrap();
    runtime.compact(&owner, "s").unwrap();
    let view = runtime.inspect(&owner, "s").unwrap();
    assert_eq!(view.cursor, 12);
    assert_eq!(view.turns.len(), 8);
    assert_eq!(view.turns[0].message, "4");
    assert_eq!(view.turns[6].reply.status, Status::Failed);
    runtime.clear(&owner, "s").unwrap();
    let view = runtime.inspect(&owner, "s").unwrap();
    assert!(view.turns.is_empty());
    assert_eq!(view.cursor, 12);
    runtime.send(&owner, "s", "fresh", "fresh").unwrap();
}

#[test]
fn receipt_journal_failure_does_not_repeat_an_admitted_turn() {
    let calls = AtomicUsize::new(0);
    let provider = |turn: Turn<'_>| {
        calls.fetch_add(1, Ordering::SeqCst);
        assert!(!turn.receipt.is_empty());
        Ok("saved".to_owned())
    };
    let runtime = Runtime::new(provider, MemoryStore::default());
    let owner = owner();
    runtime.open(&owner, "s").unwrap();
    let mut accepted = String::new();
    let result = runtime.send_recorded(&owner, "s", "hello", "one", |id| {
        accepted = id.to_owned();
        false
    });
    assert_eq!(result, Err(Error::Journal));
    let again = runtime
        .send_recorded(&owner, "s", "hello", "one", |id| id == accepted)
        .unwrap();
    assert_eq!(again.receipt, accepted);
    assert_eq!(
        runtime.recover(&owner, "s", &accepted).unwrap(),
        Some(again)
    );
    assert_eq!(calls.load(Ordering::SeqCst), 1);
}

#[test]
fn input_output_and_lifetime_turn_bounds() {
    let owner = owner();
    let runtime = Runtime::new(
        |turn: Turn<'_>| {
            Ok(match turn.message {
                "large" => "🙂".repeat(4097),
                "blank" => "  ".to_owned(),
                _ => "ok".to_owned(),
            })
        },
        MemoryStore::default(),
    );
    assert!(matches!(
        Scope::new("app", "", "member"),
        Err(Error::Invalid)
    ));
    assert_eq!(runtime.open(&owner, "  "), Err(Error::Invalid));
    runtime.open(&owner, "s").unwrap();
    assert_eq!(
        runtime.send(&owner, "s", "🙂".repeat(2049).as_str(), "x"),
        Err(Error::Invalid)
    );
    assert_eq!(runtime.send(&owner, "s", "hello", ""), Err(Error::Invalid));
    for message in ["large", "blank"] {
        let failed = runtime.send(&owner, "s", message, message).unwrap();
        assert_eq!(failed.status, Status::Failed);
        assert!(failed.text.is_none());
    }
    for index in 2..100 {
        runtime.send(&owner, "s", "ok", &index.to_string()).unwrap();
    }
    runtime.compact(&owner, "s").unwrap();
    assert_eq!(runtime.send(&owner, "s", "new", "new"), Err(Error::Limit));
    runtime.clear(&owner, "s").unwrap();
    assert_eq!(runtime.send(&owner, "s", "new", "new"), Err(Error::Limit));
}

#[test]
fn separator_characters_cannot_collapse_scopes_or_sessions() {
    let a = Scope::new("app", "org/member", "alias").unwrap();
    let b = Scope::new("app", "org", "member/alias").unwrap();
    let runtime = Runtime::new(
        |_: Turn<'_>| Ok("private".to_owned()),
        MemoryStore::default(),
    );
    runtime.open(&a, "s").unwrap();
    let reply = runtime.send(&a, "s", "hello", "key").unwrap();
    assert_eq!(
        runtime.recover(&b, "s", &reply.receipt),
        Err(Error::Unavailable)
    );
    runtime.open(&a, "other").unwrap();
    assert_eq!(runtime.recover(&a, "other", &reply.receipt).unwrap(), None);
}

#[cfg(feature = "sqlite")]
mod durable {
    use super::*;
    use ever_zero_agent::SqliteStore;

    #[test]
    fn durable_storage_rejects_ephemeral_paths() {
        for path in ["", ":memory:", "file:session?mode=memory&cache=shared"] {
            assert!(matches!(SqliteStore::open(path), Err(Error::Invalid)));
        }
    }

    #[test]
    fn restart_replays_a_receipt_and_keeps_cleared_key_reservations() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("receipts.db");
        let owner = owner();
        let open = || SqliteStore::open(&path).unwrap();
        let first = Runtime::new(|_: Turn<'_>| Ok("first".to_owned()), open());
        first.open(&owner, "s").unwrap();
        let reply = first.send(&owner, "s", "hello", "k").unwrap();
        drop(first);

        let next = Runtime::new(|_: Turn<'_>| panic!("must not generate"), open());
        assert_eq!(
            next.recover(&owner, "s", &reply.receipt).unwrap(),
            Some(reply.clone())
        );
        assert_eq!(next.send(&owner, "s", "hello", "k").unwrap(), reply);
        next.clear(&owner, "s").unwrap();
        drop(next);

        let last = Runtime::new(|_: Turn<'_>| panic!("must not generate"), open());
        assert_eq!(last.recover(&owner, "s", &reply.receipt).unwrap(), None);
        assert_eq!(last.send(&owner, "s", "hello", "k"), Err(Error::Conflict));
    }

    #[test]
    fn second_connection_cannot_repeat_an_active_turn_and_close_fences_a_late_writer() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sessions.db");
        let owner = owner();
        let open = || SqliteStore::open(&path).unwrap();
        let second = Runtime::new(|_: Turn<'_>| panic!("duplicate inference"), open());
        let provider = |turn: Turn<'_>| {
            let inspection = second.inspect(&owner, "s").unwrap();
            assert_eq!(inspection.cursor, 0);
            assert_eq!(inspection.active_receipt.as_deref(), Some(turn.receipt));
            assert_eq!(second.recover(&owner, "s", turn.receipt).unwrap(), None);
            assert_eq!(second.send(&owner, "s", "first", "k"), Err(Error::Busy));
            assert_eq!(second.send(&owner, "s", "other", "other"), Err(Error::Busy));
            assert_eq!(second.compact(&owner, "s"), Err(Error::Busy));
            assert_eq!(second.clear(&owner, "s"), Err(Error::Busy));
            second.close(&owner, "s").unwrap();
            Ok("late".to_owned())
        };
        let first = Runtime::new(provider, open());
        first.open(&owner, "s").unwrap();
        assert_eq!(
            first.send(&owner, "s", "first", "k"),
            Err(Error::Concurrent)
        );
        assert_eq!(second.inspect(&owner, "s"), Err(Error::Unavailable));
        assert_eq!(first.open(&owner, "s"), Err(Error::Exists));
    }
}
