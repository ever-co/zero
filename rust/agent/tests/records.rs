//! 073 T001–002. Conditional writes and independent host interoperability.
#![cfg(feature = "sqlite")]
use ever_zero_agent::records::*;
use rusqlite::Connection;
use std::{
    path::Path,
    process::Command,
    sync::{Arc, Barrier},
};

fn open(path: &Path, scope: &str) -> SqliteRecords {
    SqliteRecords::new(Connection::open(path).unwrap(), scope).unwrap()
}

fn write<'a>(key: &'a str, value: &'a str, expected: Option<&'a str>) -> Write<'a> {
    Write {
        key,
        value,
        expected,
    }
}
fn token(status: Written) -> String {
    match status {
        Written::Updated(v) => v,
        Written::Conflict => panic!("expected a new version"),
    }
}

#[test]
fn conditional_writes_are_ordered_and_prefixes_are_literal() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("db");
    let mut store = open(&path, "a");
    let mut other = open(&path, "b");
    let key = "x_%🔖";
    other.put(write(key, "private", None)).unwrap();
    assert!(store.batch(&[]).unwrap().is_empty());
    let original = token(store.put(write(key, "before", None)).unwrap());
    let results = store
        .batch(&[
            write(key, "after", Some(&original)),
            write(key, "stale", Some(&original)),
            write("x_%界", "two", None),
            write("x_%界", "duplicate", None),
            write("X_%", "three", None),
            write("x1%", "four", None),
        ])
        .unwrap();
    assert_eq!(results[1], Written::Conflict);
    assert_eq!(results[3], Written::Conflict);
    assert_eq!(store.list("x_%").unwrap(), ["x_%界", key]);
    let current = store.get(key).unwrap().unwrap();
    assert_eq!(current.value, "after");
    assert_ne!(current.version, original);
    assert_eq!(store.remove_prefix(""), Err(RecordError::Invalid));
    store.remove_prefix("x_%").unwrap();
    assert_eq!(store.list("").unwrap(), ["X_%", "x1%"]);
    assert_eq!(other.get(key).unwrap().unwrap().value, "private");
    store.put(write(key, "after", None)).unwrap();
    assert_eq!(
        store
            .put(write(key, "old", Some(&current.version)))
            .unwrap(),
        Written::Conflict
    );
    store.remove(key).unwrap();
    store.remove(key).unwrap();
}

#[test]
fn rolls_back_failed_storage_and_rejects_invalid_batches() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("db");
    let mut db = open(&path, "scope");
    let insert = write("ok", "first", None);
    assert_eq!(
        db.batch(&[insert, write("bad\0", "next", None)]),
        Err(RecordError::Invalid)
    );
    assert_eq!(db.batch(&[insert; 1025]), Err(RecordError::Limit));
    Connection::open(&path)
        .unwrap()
        .execute_batch(
            "CREATE TRIGGER interrupt BEFORE INSERT ON zero_record_v1
        WHEN NEW.value='second' BEGIN SELECT RAISE(ABORT, 'private'); END",
        )
        .unwrap();
    assert_eq!(
        db.batch(&[insert, write("b", "second", None)]),
        Err(RecordError::Unavailable)
    );
    assert!(db.list("").unwrap().is_empty());
}

#[test]
fn a_racing_version_has_one_winner() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("db");
    let mut store = open(&path, "scope");
    let version = token(store.put(write("k", "first", None)).unwrap());
    let go = Arc::new(Barrier::new(2));
    let threads = ["left", "right"].map(|value| {
        let mut db = open(&path, "scope");
        let go = go.clone();
        let version = version.clone();
        std::thread::spawn(move || {
            go.wait();
            db.put(write("k", value, Some(&version))).unwrap()
        })
    });
    let results = threads.map(|t| t.join().unwrap());
    assert_eq!(
        results
            .iter()
            .filter(|r| matches!(r, Written::Updated(_)))
            .count(),
        1
    );
    assert!(results.contains(&Written::Conflict));
}

#[test]
#[ignore = "build @ever-zero/runtime-native and use Node with node:sqlite"]
fn versions_survive_language_and_process_changes() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("db");
    let mut db = open(&path, "desk");
    let key = "lines:書架/1";
    let version = token(db.put(write(key, "rust", None)).unwrap());
    let ts = Command::new("node")
        .arg(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../packages/plugins/runtime-native/test/record-worker.mjs"
        ))
        .arg(&path)
        .arg(&version)
        .output()
        .unwrap();
    assert!(
        ts.status.success(),
        "{}",
        String::from_utf8_lossy(&ts.stderr)
    );
    let next = String::from_utf8(ts.stdout).unwrap();
    assert_eq!(db.get(key).unwrap().unwrap().value, "TypeScript");
    assert_eq!(db.list("lines:書架/").unwrap(), [key, "lines:書架/2"]);
    assert_eq!(
        db.put(write(key, "stale", Some(&version))).unwrap(),
        Written::Conflict
    );
    assert_ne!(
        token(db.put(write(key, "again", Some(&next))).unwrap()),
        next
    );
}
