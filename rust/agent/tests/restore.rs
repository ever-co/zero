//! 059 FR-006. Private release snapshot and restore with a policy and a fixed deadline.
#![cfg(feature = "sqlite")]
use ever_zero_agent::{
    Answer, Error, InputKind, InputRequest, Interaction, InteractionContext, InteractionPolicy,
    Runtime, Scope, SqliteStore, Turn,
};
use std::sync::atomic::{AtomicUsize, Ordering};

struct Gate;
impl InteractionPolicy for Gate {
    fn request(&self, ctx: &InteractionContext<'_>) -> Result<Option<InputRequest>, Error> {
        Ok((ctx.message == "review").then(|| InputRequest {
            prompt: "Continue?".into(),
            kind: InputKind::Approval,
        }))
    }
    fn validate(&self, _: &InteractionContext<'_>, _: &Interaction, _: &Answer<'_>) -> bool {
        true
    }
}

#[test]
fn restored_sessions_keep_owner_expiry_tombstones_and_answers() {
    let dir = tempfile::tempdir().unwrap();
    let source = dir.path().join("source");
    let copy = dir.path().join("backup");
    let calls = AtomicUsize::new(0);
    let load = |db| {
        Runtime::new(
            |_: Turn<'_>| {
                calls.fetch_add(1, Ordering::SeqCst);
                Ok("done".into())
            },
            db,
        )
        .with_interactions("v1", 60000, Gate)
        .unwrap()
    };
    let owner = Scope::new("desk", "org", "member").unwrap();
    let other = Scope::new("desk", "other", "member").unwrap();
    let first = load(SqliteStore::open(&source).unwrap());
    for name in ["open", "ended", "wait"] {
        first.open(&owner, name).unwrap();
    }
    first.close(&owner, "ended").unwrap();
    let reply = first.send(&owner, "open", "hello", "once").unwrap();
    first.send(&owner, "wait", "review", "k").unwrap();
    let id = first.pending(&owner, "wait").unwrap().unwrap().id;
    assert_eq!(first.inspect(&other, "open"), Err(Error::Unavailable));
    let old = load(first.into_store()).with_lifetime(500).unwrap();
    old.open(&owner, "old").unwrap();
    let mut store = old.into_store();
    assert!(store.snapshot("relative").is_err());
    store.snapshot(&copy).unwrap();
    assert!(store.snapshot(&copy).is_err());
    drop(store);

    let restored = load(SqliteStore::open(&copy).unwrap());
    assert_eq!(restored.inspect(&other, "open"), Err(Error::Unavailable));
    assert_eq!(restored.inspect(&owner, "ended"), Err(Error::Unavailable));
    assert_eq!(
        restored.send(&owner, "open", "hello", "once").unwrap(),
        reply
    );
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    assert_eq!(restored.pending(&owner, "wait").unwrap().unwrap().id, id);
    restored
        .respond(&owner, "wait", &id, Answer::Option("approve"))
        .unwrap();
    assert_eq!(calls.load(Ordering::SeqCst), 2);
    std::thread::sleep(std::time::Duration::from_millis(510));
    assert_eq!(restored.inspect(&owner, "old"), Err(Error::Unavailable));
    assert_eq!(restored.open(&owner, "old"), Err(Error::Exists));
}
