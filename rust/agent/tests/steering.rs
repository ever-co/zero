//! 074. A second handle can amend the running turn but cannot publish its answer.
use ever_zero_agent::{
    AgentProvider, Error, GenerationFailed, MemoryStore, ProgressStatus, Runtime, Scope,
    SessionStore, Status, Turn,
};
use serde::Deserialize;
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, AtomicUsize, Ordering},
    mpsc,
};
use std::time::Duration;

#[derive(Deserialize)]
struct Cases {
    opening: String,
    edits: Vec<String>,
    overflow: String,
    joint: String,
    answer: String,
    late: String,
    limits: Vec<(String, String, usize, bool)>,
}
fn cases() -> Cases {
    serde_json::from_str(include_str!(
        "../../../docs/specs/074-turn-steering/cases-v1.json"
    ))
    .unwrap()
}
fn caller() -> Scope {
    Scope::new("desk", "north", "reader").unwrap()
}
const WAIT: Duration = Duration::from_secs(10);

struct Paused {
    calls: Arc<AtomicUsize>,
    admitted: mpsc::SyncSender<String>,
    pending: Mutex<mpsc::Receiver<()>>,
}
impl AgentProvider for Paused {
    fn generate(&self, _: Turn<'_>) -> Result<String, GenerationFailed> {
        panic!("wrong generation mode")
    }
    fn generate_revisable(
        &self,
        turn: Turn<'_>,
        _: Option<&str>,
        changed: &dyn Fn() -> bool,
    ) -> Result<String, GenerationFailed> {
        let test = cases();
        assert!(turn.history.is_empty());
        if self.calls.fetch_add(1, Ordering::SeqCst) == 0 {
            assert_eq!(turn.message, test.opening);
            assert!(!changed());
            self.admitted.send(turn.receipt.to_owned()).unwrap();
            self.pending.lock().unwrap().recv_timeout(WAIT).unwrap();
            assert!(changed());
            return Ok(test.late);
        }
        assert_eq!(turn.message, test.joint);
        assert!(!changed());
        Ok(test.answer)
    }
}

fn exercise<S: SessionStore>(connect: impl Fn() -> S) {
    let owner = caller();
    let test = cases();
    let (begin, entered) = mpsc::sync_channel(1);
    let (release, wait) = mpsc::sync_channel(1);
    let calls = Arc::new(AtomicUsize::new(0));
    let host = Runtime::new(
        Paused {
            calls: calls.clone(),
            admitted: begin,
            pending: Mutex::new(wait),
        },
        connect(),
    )
    .with_steering("v1", |_| true)
    .unwrap();
    host.open(&owner, "s").unwrap();
    let resume = |policy: &str| {
        Runtime::new(
            |_: Turn<'_>| panic!("must never run on another worker"),
            connect(),
        )
        .with_steering(policy, |ctx| {
            ctx.scope.principal() == "reader"
                && ctx.session == "s"
                && !ctx.message.contains("denied")
        })
        .unwrap()
    };
    let other = resume("v1");
    let mut receipts = vec![];
    let result = std::thread::scope(|scope| {
        let first = scope.spawn(|| host.send(&owner, "s", &test.opening, "initial"));
        let target = entered.recv_timeout(WAIT).unwrap();
        let amend = |message: &str, key: &str| other.steer(&owner, "s", &target, message, key);
        assert_eq!(
            other.steer(&owner, "s", "wrong", "change", "x"),
            Err(Error::Stale)
        );
        assert_eq!(
            other.steer(
                &Scope::new("desk", "other", "reader").unwrap(),
                "s",
                &target,
                "change",
                "x"
            ),
            Err(Error::Unavailable)
        );
        assert_eq!(amend("denied", "x"), Err(Error::Rejected));
        assert_eq!(
            resume("v2").steer(&owner, "s", &target, "change", "x"),
            Err(Error::Rejected)
        );
        assert_eq!(amend("edit", "initial"), Err(Error::Conflict));
        assert_eq!(other.compact(&owner, "s"), Err(Error::Busy));
        receipts.push(target.clone());
        for (i, text) in test.edits.iter().enumerate() {
            let key = format!("edit-{i}");
            let receipt = amend(text, &key).unwrap();
            assert!(!receipts.contains(&receipt));
            assert_eq!(amend(text, &key), Ok(receipt.clone()));
            assert_eq!(
                other.receipt_for(&owner, "s", &key).unwrap(),
                Some(receipt.clone())
            );
            receipts.push(receipt);
        }
        assert_eq!(amend(&test.overflow, "more"), Err(Error::Limit));
        assert_eq!(amend("changed", "edit-0"), Err(Error::Conflict));
        let progress = other
            .progress(&owner, "s", &receipts[1], None)
            .unwrap()
            .unwrap();
        assert_eq!(progress.status, ProgressStatus::Running);
        assert!(progress.preview.is_none());
        assert_eq!(
            other.delivery_receipts(&owner, "s", &target).unwrap(),
            receipts
        );
        let snapshot = other.view(&owner, "s").unwrap();
        for receipt in &receipts {
            assert_eq!(snapshot.by_receipt(receipt).unwrap().turn_id, target);
        }
        assert!(
            other
                .operation_view(&owner, "s", "edit-0")
                .unwrap()
                .is_none()
        );
        assert_eq!(
            other
                .operation_view(&owner, "s", "initial")
                .unwrap()
                .unwrap()
                .receipts,
            receipts
        );
        release.send(()).unwrap();
        first.join().unwrap().unwrap()
    });
    assert_eq!(result.status, Status::Completed);
    assert_eq!(result.text.as_ref(), Some(&test.answer));
    assert_eq!(
        host.send(&owner, "s", &test.opening, "initial").unwrap(),
        result
    );
    assert_eq!(calls.load(Ordering::SeqCst), 2);
    drop(host);
    drop(other);

    let restored = resume("v1");
    let view = restored.inspect(&owner, "s").unwrap();
    assert_eq!(view.turns.len(), 1);
    assert_eq!(view.turns[0].message, test.joint);
    for receipt in &receipts {
        let reply = restored.recover(&owner, "s", receipt).unwrap().unwrap();
        assert_eq!(reply.receipt, *receipt);
        assert_eq!(reply.text, result.text);
    }
    let retry = || restored.steer(&owner, "s", &result.receipt, &test.edits[0], "edit-0");
    assert_eq!(retry(), Ok(receipts[1].clone()));
    assert_eq!(
        restored.send(&owner, "s", "changed", "edit-0"),
        Err(Error::Conflict)
    );
    let writer = Runtime::new(|_: Turn<'_>| Ok("new answer".into()), connect())
        .with_context_turns(1)
        .unwrap()
        .with_steering("v1", |_| true)
        .unwrap();
    writer.compact(&owner, "s").unwrap();
    assert_eq!(retry(), Ok(receipts[1].clone()));
    let recent = writer.send(&owner, "s", "recent", "recent").unwrap();
    writer.compact(&owner, "s").unwrap();
    drop(writer);
    let next = resume("v1");
    assert_eq!(next.inspect(&owner, "s").unwrap().cursor, 2);
    assert_eq!(
        next.recover(&owner, "s", &recent.receipt).unwrap(),
        Some(recent.clone())
    );
    for receipt in &receipts {
        assert_eq!(next.recover(&owner, "s", receipt).unwrap(), None);
    }
    assert_eq!(next.receipt_for(&owner, "s", "edit-0").unwrap(), None);
    assert_eq!(retry(), Err(Error::Conflict));
    restored.clear(&owner, "s").unwrap();
    assert_eq!(restored.receipt_for(&owner, "s", "edit-0").unwrap(), None);
    assert_eq!(restored.recover(&owner, "s", &receipts[1]).unwrap(), None);
    assert_eq!(retry(), Err(Error::Conflict));
}

#[test]
fn memory_edits() {
    let store = MemoryStore::default();
    exercise(|| store.clone())
}

#[test]
#[cfg(feature = "sqlite")]
fn sqlite_workers() {
    let dir = tempfile::tempdir().unwrap();
    exercise(|| ever_zero_agent::SqliteStore::open(dir.path().join("db")).unwrap());
}

#[test]
fn combined_limits() {
    let owner = caller();
    for (initial, word, count, accepted) in cases().limits {
        let store = MemoryStore::default();
        let host = Runtime::new(
            |turn: Turn<'_>| Ok(turn.message.len().to_string()),
            store.clone(),
        )
        .with_steering("v", |_| true)
        .unwrap();
        let other = Runtime::new(|_: Turn<'_>| panic!(), store)
            .with_steering("v", |_| true)
            .unwrap();
        host.open(&owner, "s").unwrap();
        let text = word.repeat(count);
        let reply = host
            .send_recorded(&owner, "s", &initial, "open", |receipt| {
                assert_eq!(
                    other.steer(&owner, "s", receipt, &text, "edit").is_ok(),
                    accepted
                );
                true
            })
            .unwrap();
        assert_eq!(
            reply.text,
            Some((initial.len() + if accepted { 1 + text.len() } else { 0 }).to_string())
        );
    }
}

#[test]
fn revoke_and_cancel_before_release() {
    for cancel in [false, true] {
        let owner = caller();
        let store = MemoryStore::default();
        let admitted = Arc::new(AtomicBool::new(true));
        let policy = admitted.clone();
        let other = Runtime::new(|_: Turn<'_>| panic!(), store.clone())
            .with_steering("v", |_| true)
            .unwrap();
        let host = Runtime::new(
            |turn: Turn<'_>| {
                if cancel {
                    other.cancel(&owner, "s", turn.receipt).unwrap();
                } else {
                    admitted.store(false, Ordering::SeqCst);
                }
                Ok("must not publish".into())
            },
            store,
        )
        .with_steering("v", move |_| policy.load(Ordering::SeqCst))
        .unwrap();
        host.open(&owner, "s").unwrap();
        let result = host.send(&owner, "s", "draft", "open");
        if cancel {
            assert_eq!(result, Err(Error::Stale));
        } else {
            assert_eq!(result.unwrap().status, Status::Failed);
        }
        let receipt = host.receipt_for(&owner, "s", "open").unwrap().unwrap();
        assert!(host.recover(&owner, "s", &receipt).unwrap().is_none());
    }
}

#[test]
fn expiry_fences_edit_and_late_release() {
    let owner = caller();
    let store = MemoryStore::default();
    let other = Runtime::new(|_: Turn<'_>| panic!(), store.clone())
        .with_steering("v", |_| true)
        .unwrap();
    let host = Runtime::new(
        |turn: Turn<'_>| {
            std::thread::sleep(Duration::from_millis(250));
            assert_eq!(
                other.steer(&owner, "s", turn.receipt, "correction", "edit"),
                Err(Error::Unavailable)
            );
            Ok("late".into())
        },
        store,
    )
    .with_steering("v", |_| true)
    .unwrap()
    .with_lifetime(200)
    .unwrap();
    host.open(&owner, "s").unwrap();
    assert_eq!(
        host.send(&owner, "s", "draft", "open"),
        Err(Error::Unavailable)
    );
    assert_eq!(
        host.receipt_for(&owner, "s", "open"),
        Err(Error::Unavailable)
    );
}
