//! 058 FR-004. Two independent processes can share one private action ledger.
#![cfg(feature = "sqlite")]
use ever_zero_web::ledger::{ActionKey, ActionResponse, Limits, Mutation, SqliteActionLedger};
use std::path::Path;
use std::process::Command;

fn action(actor: &str, id: &str, bytes: &[u8]) -> ActionKey {
    ActionKey::new("https://example.test/a", "post", "org", actor, id, bytes).unwrap()
}
fn key(id: &str) -> ActionKey {
    action("Mélanie", id, br#"{"n":1}"#)
}
fn saved() -> ActionResponse {
    ActionResponse {
        status: 201,
        body: "saved".into(),
    }
}
fn open(path: &Path) -> SqliteActionLedger {
    SqliteActionLedger::open(path, Limits::default()).unwrap()
}
fn write() -> Option<Mutation> {
    Some(Mutation {
        response: saved(),
        invalidate: true,
    })
}
fn never<T>() -> T {
    panic!("unexpected callback")
}

#[test]
fn separate_connections_replay_without_locking_callbacks() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("ledger");
    let mut one = open(&path);
    let mut two = open(&path);
    let id = key("one");
    let first = one
        .run(
            &id,
            || {
                assert_eq!(two.run(&id, never, never).unwrap().status, 503);
                assert!(two.inspect(&id).unwrap().is_some());
                write()
            },
            || false,
        )
        .unwrap();
    assert_eq!(first.status, 503);
    assert_eq!(
        two.run(&id, never, || {
            assert_eq!(one.run(&id, never, never).unwrap().status, 503);
            true
        })
        .unwrap(),
        saved()
    );
    assert_eq!(open(&path).run(&id, never, never).unwrap(), saved());
    assert_eq!(
        one.run(&action("Mélanie", "one", br#"{ "n":1}"#), never, never)
            .unwrap()
            .status,
        409
    );
    assert_eq!(
        two.run(&action("other", "one", br#"{"n":1}"#), write, || true)
            .unwrap(),
        saved()
    );
}

#[test]
fn reconciliation_and_a_new_lease_fence_the_old_owner() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("ledger");
    let mut one = open(&path);
    let mut two = open(&path);
    let id = key("lost");
    let lost = one
        .run(
            &id,
            || {
                let reservation = two.inspect(&id).unwrap().unwrap();
                let mut wrong = reservation.clone();
                wrong.started_at += 1;
                assert!(!two.reconcile(&id, &wrong, None).unwrap());
                assert!(two.reconcile(&id, &reservation, Some(saved())).unwrap());
                assert!(!two.reconcile(&id, &reservation, None).unwrap());
                write()
            },
            never,
        )
        .unwrap();
    assert_eq!(lost.status, 503);
    let late = one
        .run(&id, never, || {
            // Simulate lease expiry on a private temporary database.
            rusqlite::Connection::open(&path)
                .unwrap()
                .execute(
                    "UPDATE ever_zero_action_receipts SET stamp=0 WHERE phase='invalidating'",
                    [],
                )
                .unwrap();
            assert_eq!(two.run(&id, never, || true).unwrap(), saved());
            true
        })
        .unwrap();
    assert_eq!(late.status, 503);
    assert_eq!(one.run(&id, never, never).unwrap(), saved());
}

#[test]
fn capacity_invalid_results_and_retention() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("ledger");
    let mut host = SqliteActionLedger::open(
        &path,
        Limits {
            capacity: 1,
            ..Limits::default()
        },
    )
    .unwrap();
    let invalid = host
        .run(
            &key("bad"),
            || {
                Some(Mutation {
                    response: ActionResponse {
                        status: 204,
                        body: "secret".into(),
                    },
                    invalidate: false,
                })
            },
            || true,
        )
        .unwrap();
    assert_eq!(invalid.status, 500);
    assert!(!invalid.body.contains("secret"));
    assert_eq!(host.run(&key("next"), never, never).unwrap().status, 503);
    rusqlite::Connection::open(&path)
        .unwrap()
        .execute(
            "UPDATE ever_zero_action_receipts SET stamp=0 WHERE phase='settled'",
            [],
        )
        .unwrap();
    assert_eq!(host.run(&key("next"), write, || true).unwrap(), saved());
}

#[test]
#[ignore = "requires Node and the built TypeScript runtime"]
fn cross_language_receipts() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("ledger");
    let node = |mode: &str, id: &str| {
        let result = Command::new("node")
            .args(["--import", "tsx"])
            .arg(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/tests/action-worker.mjs"
            ))
            .arg(&path)
            .args([mode, id])
            .status()
            .unwrap();
        assert_eq!(result.code(), Some(if mode == "crash" { 41 } else { 0 }));
    };
    node("conversation", "question");
    let conversation = |binding: &str| {
        ActionKey::conversation(
            "https://example.test/a",
            "post",
            "org",
            "Mélanie",
            "question",
            binding,
            br#"{"message":"Read"}"#,
        )
        .unwrap()
    };
    let (receipt, delivery) = conversation("desk-v1");
    let response = open(&path).run(&receipt, never, never).unwrap();
    assert_eq!(response.status, 200);
    let value: serde_json::Value = serde_json::from_str(&response.body).unwrap();
    assert_eq!(value["data"]["text"], delivery);
    let (other, other_delivery) = conversation("desk-v2");
    assert_ne!(delivery, other_delivery);
    assert_eq!(open(&path).run(&other, write, || true).unwrap(), saved());
    node("issue", "node");
    assert_eq!(
        open(&path).run(&key("node"), never, never).unwrap(),
        saved()
    );
    assert_eq!(
        open(&path).run(&key("rust"), write, || true).unwrap(),
        saved()
    );
    node("replay", "rust");
    node("pending", "pending-node");
    assert_eq!(
        open(&path)
            .run(&key("pending-node"), never, || true)
            .unwrap(),
        saved()
    );
    assert_eq!(
        open(&path)
            .run(&key("pending-rust"), write, || false)
            .unwrap()
            .status,
        503
    );
    node("resume", "pending-rust");
    node("crash", "lost");
    let mut host = open(&path);
    let lost = key("lost");
    assert_eq!(host.run(&lost, never, never).unwrap().status, 503);
    let reservation = host.inspect(&lost).unwrap().unwrap();
    assert!(host.reconcile(&lost, &reservation, Some(saved())).unwrap());
    node("resume", "lost");
    assert_eq!(host.run(&lost, never, never).unwrap(), saved());
}
