//! 059 FR-001. A reader can reopen storage inside a generation without a held DB lock.
use ever_zero_agent::{
    AgentProvider, Error, GenerationFailed, MemoryStore, ProgressStatus, Runtime, Scope,
    SessionStore, Turn,
};

struct Writer<F>(F);

impl<F: Fn(&str, &str) + Send + Sync> AgentProvider for Writer<F> {
    fn generate(&self, _: Turn<'_>) -> Result<String, GenerationFailed> {
        panic!("unexpected second inference")
    }

    fn generate_with_progress(
        &self,
        turn: Turn<'_>,
        publish: &mut dyn FnMut(&str) -> Result<(), GenerationFailed>,
    ) -> Result<String, GenerationFailed> {
        publish("Read")?;
        publish(&"x".repeat(16385))?;
        (self.0)(turn.receipt, "Read");
        publish("Reading")?;
        (self.0)(turn.receipt, "Reading");
        if turn.message == "fail" {
            return Err(GenerationFailed);
        }
        Ok("Complete".to_owned())
    }
}

fn scenario<S: SessionStore>(open: impl Fn() -> S + Send + Sync) {
    let owner = Scope::new("app", "org", "member").unwrap();
    let guest = Scope::new("app", "org", "visitor").unwrap();
    let read = || Runtime::new(|_: Turn<'_>| panic!("read caused inference"), open());
    let writer = Writer(|receipt: &str, expected: &str| {
        let reader = read();
        let state = reader
            .progress(&owner, "s", receipt, None)
            .unwrap()
            .unwrap();
        assert_eq!(state.status, ProgressStatus::Running);
        assert_eq!(state.preview.as_deref(), Some(expected));
        let cursor = Some(state.cursor.as_str());
        assert_eq!(read().progress(&owner, "s", receipt, cursor), Ok(None));
        assert_eq!(
            reader.progress(&owner, "s", "other", cursor),
            Err(Error::Cursor)
        );
        assert_eq!(
            reader.progress(&owner, "s", receipt, Some(&(state.cursor + "00"))),
            Err(Error::Cursor)
        );
        assert_eq!(
            reader.progress(&guest, "s", receipt, None),
            Err(Error::Unavailable)
        );
        assert_eq!(reader.recover(&owner, "s", receipt), Ok(None));
        assert!(
            reader
                .inspect(&owner, "s")
                .unwrap()
                .turns
                .iter()
                .all(|t| t.reply.receipt != receipt)
        );
    });
    let runtime = Runtime::new(writer, open());
    runtime.open(&owner, "s").unwrap();
    for (input, status) in [
        ("ask", ProgressStatus::Completed),
        ("fail", ProgressStatus::Failed),
    ] {
        let result = runtime.send(&owner, "s", input, input).unwrap();
        let state = read()
            .progress(&owner, "s", &result.receipt, None)
            .unwrap()
            .unwrap();
        assert_eq!(state.status, status);
        assert_eq!(state.preview, None);
        assert_eq!(read().send(&owner, "s", input, input), Ok(result.clone()));
        read().clear(&owner, "s").unwrap();
        assert_eq!(
            read()
                .progress(&owner, "s", &result.receipt, Some(&state.cursor))
                .unwrap()
                .unwrap()
                .status,
            ProgressStatus::Missing
        );
    }
}

#[test]
fn memory_preview() {
    let store = MemoryStore::default();
    scenario(|| store.clone());
}

#[cfg(feature = "sqlite")]
#[test]
fn sqlite_reopen() {
    let temp = tempfile::tempdir().unwrap();
    scenario(|| ever_zero_agent::SqliteStore::open(temp.path().join("session.db")).unwrap());
}

#[test]
fn close_fences_progress() {
    let store = MemoryStore::default();
    let owner = Scope::new("app", "org", "member").unwrap();
    let reader = Runtime::new(|_: Turn<'_>| panic!(), store.clone());
    let runtime = Runtime::new(
        Writer(|_: &str, _: &str| reader.close(&owner, "s").unwrap()),
        store,
    );
    runtime.open(&owner, "s").unwrap();
    assert_eq!(
        runtime.send(&owner, "s", "ask", "key"),
        Err(Error::Concurrent)
    );
}

#[cfg(feature = "sqlite")]
#[test]
fn abandoned_progress_survives_writer_loss_without_retry() {
    let dir = tempfile::tempdir().unwrap();
    let open = || ever_zero_agent::SqliteStore::open(dir.path().join("db")).unwrap();
    let owner = Scope::new("app", "org", "member").unwrap();
    let lost = std::panic::catch_unwind(|| {
        let runtime = Runtime::new(Writer(|_: &str, _: &str| panic!("writer lost")), open());
        runtime.open(&owner, "s").unwrap();
        let _ = runtime.send(&owner, "s", "ask", "key");
    });
    assert!(lost.is_err());
    let reader = Runtime::new(|_: Turn<'_>| panic!("duplicate inference"), open());
    let id = reader.inspect(&owner, "s").unwrap().active_receipt.unwrap();
    let current = reader.progress(&owner, "s", &id, None).unwrap().unwrap();
    assert_eq!(current.preview.as_deref(), Some("Read"));
    assert_eq!(reader.recover(&owner, "s", &id), Ok(None));
    assert_eq!(reader.send(&owner, "s", "ask", "key"), Err(Error::Busy));
}
