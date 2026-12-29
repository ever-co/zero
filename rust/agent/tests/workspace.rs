//! 069 shared file operations and release gates.
use ever_zero_agent::workspace::{Entry, Error, Request, Storage, Workspace};
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::{
    Mutex,
    atomic::{AtomicBool, Ordering},
};

#[derive(Deserialize)]
struct Case {
    scope: String,
    files: Vec<Entry>,
    calls: Vec<Call>,
    review: Value,
    #[serde(rename = "final")]
    result: Vec<Entry>,
}

#[derive(Deserialize)]
struct Call {
    request: Value,
    expected: Value,
}

fn case() -> Case {
    serde_json::from_str(include_str!(
        "../../../docs/specs/069-agent-workspace/workspace-v1.json"
    ))
    .unwrap()
}

fn write(path: &str) -> Request {
    Request::WriteFile {
        path: path.into(),
        text: "hello".into(),
    }
}

#[test]
fn operations_and_versions_match_shared_contract() {
    let c = case();
    let mut work = Workspace::new(&c.scope, &c.files, 64, |_, _| true).unwrap();
    for call in &c.calls {
        let reply = serde_json::from_value(call.request.clone())
            .map_err(|_| Error::Invalid)
            .and_then(|input| work.call(input));
        let actual = match reply {
            Ok(data) => json!(data),
            Err(error) => json!({"error":error}),
        };
        assert_eq!(actual, call.expected, "{}", call.request);
    }
    let review = work.review().unwrap();
    assert_eq!(json!(review), c.review);
    assert_eq!(
        work.release(&[], &review.base, &review.proposal),
        Err(Error::Conflict)
    );
    assert_eq!(
        work.release(&c.files, &review.base, &review.proposal)
            .unwrap(),
        c.result
    );
    assert_eq!(work.call(write("more")).unwrap_err(), Error::Closed);
}

#[test]
fn scope_budget_and_current_grants_bound_every_call() {
    let revoked = AtomicBool::new(false);
    let mut work = Workspace::new("desk", &[], 2, |scope, op| {
        scope == "desk" && op != "grep" && !revoked.load(Ordering::SeqCst)
    })
    .unwrap();
    let other = Workspace::new("other", &[], 1, |_, _| true)
        .unwrap()
        .review()
        .unwrap();
    assert_eq!(
        work.release(&[], &other.base, &other.proposal),
        Err(Error::Conflict)
    );
    let before = work.review().unwrap();
    assert_eq!(
        work.call(Request::Grep {
            query: "secret".into()
        })
        .unwrap_err(),
        Error::Denied
    );
    work.call(write("draft")).unwrap();
    assert_eq!(work.call(write("extra")).unwrap_err(), Error::Limit);
    assert_eq!(
        work.release(&[], &before.base, &before.proposal),
        Err(Error::Conflict)
    );
    let actual = work.review().unwrap();
    revoked.store(true, Ordering::SeqCst);
    assert_eq!(work.review().unwrap_err(), Error::Denied);
    assert_eq!(
        work.release(&[], &actual.base, &actual.proposal),
        Err(Error::Denied)
    );
    work.close();
    assert_eq!(work.review().unwrap_err(), Error::Closed);
}

#[test]
fn bounds_are_atomic() {
    let files = vec![Entry {
        path: "source".into(),
        text: "x\n".repeat(65),
    }];
    let mut work = Workspace::new("desk", &files, 8, |_, _| true).unwrap();
    assert_eq!(
        work.call(Request::Grep { query: "x".into() }).unwrap_err(),
        Error::Limit
    );
    assert_eq!(
        work.call(Request::WriteFile {
            path: "large".into(),
            text: "é".repeat(8193)
        })
        .unwrap_err(),
        Error::Invalid
    );
    assert!(work.review().unwrap().changes.is_empty());
    let full: Vec<_> = (0..16)
        .map(|i| Entry {
            path: format!("file{i}"),
            text: "q".repeat(16384),
        })
        .collect();
    let mut work = Workspace::new("full", &full, 2, |_, _| true).unwrap();
    assert_eq!(work.call(write("extra")).unwrap_err(), Error::Limit);
    assert!(work.review().unwrap().changes.is_empty());
}

struct Store {
    files: Mutex<Vec<Entry>>,
    race: bool,
    lost_ack: bool,
}
impl Storage for Store {
    type Failure = ();
    fn load(&self, _: &str) -> Result<Vec<Entry>, ()> {
        Ok(self.files.lock().unwrap().clone())
    }
    fn compare_exchange(
        &self,
        scope: &str,
        expected: &[Entry],
        files: &[Entry],
    ) -> Result<bool, ()> {
        assert_eq!(scope, "desk");
        let mut current = self.files.lock().unwrap();
        if self.race {
            current.push(Entry {
                path: "rival".into(),
                text: "other".into(),
            });
        }
        if *current != expected {
            return Ok(false);
        }
        *current = files.to_owned();
        if self.lost_ack { Err(()) } else { Ok(true) }
    }
}

#[test]
fn storage_checks_a_race_and_an_ambiguous_result() {
    for (race, lost_ack, result) in [
        (false, false, Ok(())),
        (true, false, Err(Error::Conflict)),
        (false, true, Err(Error::Indeterminate)),
    ] {
        let store = Store {
            files: Mutex::new(vec![]),
            race,
            lost_ack,
        };
        let mut work = Workspace::new("desk", &[], 4, |_, _| true).unwrap();
        work.call(write("draft")).unwrap();
        let review = work.review().unwrap();
        assert_eq!(work.publish(&store, &review.base, &review.proposal), result);
        assert_eq!(
            store.load("desk").unwrap()[0].path,
            if race { "rival" } else { "draft" }
        );
        assert_eq!(
            work.publish(&store, &review.base, &review.proposal),
            Err(Error::Closed)
        );
    }
}

#[cfg(feature = "sqlite")]
#[test]
fn private_snapshots_reject_stale_writes_and_damaged_state() {
    use ever_zero_agent::workspace::SqliteWorkspace;
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("snapshots");
    let sample = case();
    let store = SqliteWorkspace::open(&file, &sample.scope).unwrap();
    let actor = &sample.scope;
    assert_eq!(store.load("other"), Err(Error::Denied));
    assert!(store.compare_exchange(actor, &[], &sample.files).unwrap());
    assert!(!store.compare_exchange(actor, &[], &sample.result).unwrap());
    assert!(
        SqliteWorkspace::open(&file, "other")
            .unwrap()
            .load("other")
            .unwrap()
            .is_empty()
    );
    rusqlite::Connection::open(&file)
        .unwrap()
        .execute("UPDATE ever_zero_workspace_v1 SET files='[]'", [])
        .unwrap();
    assert_eq!(store.load(actor), Err(Error::Storage));
    assert_eq!(
        store.compare_exchange(actor, &[], &sample.result),
        Err(Error::Storage)
    );
}

#[cfg(feature = "sqlite")]
#[test]
#[ignore = "requires Node and the built workspace plugin"]
fn exchange_reviewed_snapshots() {
    use ever_zero_agent::workspace::SqliteWorkspace;
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("snapshots");
    let sample = case();
    let actor = &sample.scope;
    let node = |mode: &str| {
        let status = std::process::Command::new("node")
            .arg(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/tests/workspace-worker.mjs"
            ))
            .arg(&file)
            .arg(mode)
            .status()
            .unwrap();
        assert!(status.success());
    };
    let store = SqliteWorkspace::open(&file, actor).unwrap();
    assert!(store.compare_exchange(actor, &[], &sample.files).unwrap());
    node("change");
    assert_eq!(store.load(actor).unwrap(), sample.result);
    assert!(
        !store
            .compare_exchange(actor, &sample.files, &sample.files)
            .unwrap()
    );
    let mut draft = Workspace::new(actor, &sample.result, 1, |_, _| true).unwrap();
    draft
        .call(Request::WriteFile {
            path: "z.txt".into(),
            text: "Updated from Rust.".into(),
        })
        .unwrap();
    let review = draft.review().unwrap();
    draft
        .publish(&store, &review.base, &review.proposal)
        .unwrap();
    drop(store);
    node("reopen");
}

#[test]
fn import_is_bounded_and_authorizes_the_whole_selection() {
    use ever_zero_agent::workspace::read_workspace_files;
    use std::io::Cursor;
    let source = "\u{feff}Café 🌿";
    let files = read_workspace_files(
        &["b", "a"],
        |paths| {
            assert_eq!(paths, &["a", "b"]);
            Ok(())
        },
        |_| Ok(source.as_bytes()),
    )
    .unwrap();
    assert_eq!(files[0].path, "a");
    assert_eq!(files[1].text, source);
    let mut checks = 0;
    assert_eq!(
        read_workspace_files(
            &["a"],
            |_| {
                checks += 1;
                if checks == 4 {
                    Err(Error::Denied)
                } else {
                    Ok(())
                }
            },
            |_| Ok(source.as_bytes())
        ),
        Err(Error::Denied)
    );
    assert_eq!(
        read_workspace_files::<&[u8]>(&["../a"], |_| Ok(()), |_| panic!()),
        Err(Error::Invalid)
    );
    assert_eq!(
        read_workspace_files::<&[u8]>(&["a"], |_| Err(Error::Closed), |_| panic!()),
        Err(Error::Closed)
    );
    assert_eq!(
        read_workspace_files::<&[u8]>(
            &["a"],
            |_| Ok(()),
            |_| Err(std::io::ErrorKind::NotFound.into())
        ),
        Err(Error::Storage)
    );
    for (bytes, error) in [
        (vec![255], Error::Invalid),
        (vec![0], Error::Invalid),
        (vec![1; 16_385], Error::Limit),
    ] {
        assert_eq!(
            read_workspace_files(&["a"], |_| Ok(()), |_| Ok(Cursor::new(&bytes))),
            Err(error)
        );
    }
    let names: Vec<_> = (0..17).map(|i| format!("file{i}")).collect();
    let paths: Vec<_> = names.iter().map(String::as_str).collect();
    assert_eq!(
        read_workspace_files(&paths, |_| Ok(()), |_| Ok(Cursor::new(vec![1; 16_384]))),
        Err(Error::Limit)
    );
}
