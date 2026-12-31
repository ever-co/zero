//! 063 T016, T018. Check contention and restart independently of the catalog driver.
#![cfg(all(feature = "sqlite", feature = "catalog"))]
use ever_zero_agent::{
    GenerationFailed, Scope,
    catalog::{Caller, Entry},
    records::{Records, SqliteRecords, Write},
    selection::{Lifetime, SelectionCache, SelectionKey},
};
use rusqlite::Connection;
use serde_json::{Value, json};
use std::{path::Path, process::Command, sync::Barrier};

const BOOKS: SelectionKey<'static> = SelectionKey {
    name: "books",
    revision: "a",
    lifetime: Lifetime::Session,
};

fn store(path: &Path) -> SqliteRecords {
    SqliteRecords::new(Connection::open(path).unwrap(), "inputs").unwrap()
}
fn reader(scope: &Scope) -> Caller<'_> {
    Caller {
        scope,
        session: "s",
        receipt: "one",
    }
}
fn scope() -> Scope {
    Scope::new("desk \"東\"", "north", "reader 📘").unwrap()
}
fn fresh(_: &str) -> Result<Value, GenerationFailed> {
    panic!("Unexpected repeated lookup")
}

#[test]
fn honors_every_dimension_of_the_selection_key() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("inputs.sqlite");
    let cache = SelectionCache::new(store(&path), "blue").unwrap();
    let who = scope();
    let ctx = reader(&who);
    let load = |id: &str| Ok(json!(id));
    let id = cache.read(ctx, BOOKS, load).unwrap();
    let second = Caller {
        receipt: "two",
        ..ctx
    };
    assert_eq!(cache.read(second, BOOKS, fresh).unwrap(), id);
    let other = SelectionCache::new(store(&path), "yellow").unwrap();
    assert_ne!(other.read(ctx, BOOKS, load).unwrap(), id);
    let per_turn = SelectionKey {
        lifetime: Lifetime::Turn,
        ..BOOKS
    };
    let now = cache.read(ctx, per_turn, load).unwrap();
    assert_eq!(cache.read(ctx, per_turn, fresh).unwrap(), now);
    assert_ne!(cache.read(second, per_turn, load).unwrap(), now);
    assert_eq!(store(&path).list("").unwrap().len(), 1);
    for different in [
        Scope::new("other", who.tenant(), who.principal()).unwrap(),
        Scope::new(who.application(), "other", who.principal()).unwrap(),
        Scope::new(who.application(), who.tenant(), "other").unwrap(),
    ] {
        assert_ne!(cache.read(reader(&different), BOOKS, load).unwrap(), id);
    }
    assert_ne!(
        cache
            .read(
                Caller {
                    session: "t",
                    ..ctx
                },
                BOOKS,
                load
            )
            .unwrap(),
        id
    );
    assert_eq!(store(&path).list("").unwrap().len(), 5);
    let prefix = ever_zero_agent::selection::selection_prefix(&who, "s").unwrap();
    assert_eq!(store(&path).list(&prefix).unwrap().len(), 1);
}

#[test]
fn racing_workers_use_only_the_winning_record() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("inputs.sqlite");
    let cache = SelectionCache::new(store(&path), "blue").unwrap();
    let who = scope();
    let ctx = reader(&who);
    let both = Barrier::new(2);
    let read = |answer| {
        cache
            .read(ctx, BOOKS, |_| {
                both.wait();
                Ok(json!(answer))
            })
            .unwrap()
    };
    let result = std::thread::scope(|s| {
        let first = s.spawn(|| read("left"));
        let second = read("right");
        assert_eq!(first.join().unwrap(), second);
        second
    });
    assert_eq!(cache.read(ctx, BOOKS, fresh).unwrap(), result);
    let next = SelectionKey {
        revision: "b",
        ..BOOKS
    };
    let later = SelectionKey {
        revision: "c",
        ..BOOKS
    };
    assert!(
        cache
            .read(ctx, next, |_| {
                cache.read(ctx, later, |_| Ok(Value::Null))?;
                Ok(json!("loser"))
            })
            .is_err()
    );
    assert_eq!(cache.read(ctx, later, fresh).unwrap(), Value::Null);
}

#[test]
fn rejects_bad_inputs_and_corrupt_records() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("inputs.sqlite");
    let mut db = store(&path);
    let cache = SelectionCache::new(store(&path), "blue").unwrap();
    let who = scope();
    let ctx = reader(&who);
    let mut deep = Value::Null;
    for _ in 0..33 {
        deep = Value::Array(vec![deep]);
    }
    for bad in [
        deep,
        json!(1.5),
        json!(9_007_199_254_740_992_u64),
        json!("x".repeat(1_048_575)),
        Value::Array(vec![Value::Null; 16_384]),
    ] {
        assert!(cache.read(ctx, BOOKS, |_| Ok(bad)).is_err());
    }
    assert!(cache.read(ctx, BOOKS, |_| Err(GenerationFailed)).is_err());
    for bad in [
        vec!["a.b".into(), "a.b".into()],
        vec!["wrong".into()],
        vec!["a.b.c".into()],
    ] {
        assert!(cache.catalog(ctx, BOOKS, vec![], |_| Ok(bad)).is_err());
    }
    assert!(db.list("").unwrap().is_empty());
    cache
        .read(ctx, BOOKS, |_| Ok(json!("x".repeat(1_048_574))))
        .unwrap();
    let slot = db.list("").unwrap().pop().unwrap();
    let token = db.get(&slot).unwrap().unwrap().version;
    db.put(Write {
        key: &slot,
        expected: Some(&token),
        value: "malformed",
    })
    .unwrap();
    assert!(cache.read(ctx, BOOKS, fresh).is_err());
}

fn entries() -> Vec<Entry> {
    ["atlas.lookup", "loans.lookup"]
        .map(|name| Entry {
            name: name.into(),
            description: String::new(),
            usage: "Supply a code".into(),
            validate: Box::new(|_| panic!()),
            execute: Box::new(|_| panic!()),
        })
        .into()
}

#[test]
#[ignore = "requires Node and built native runtime"]
fn reads_both_directions_across_worker_restarts() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("inputs.sqlite");
    let worker = |action: &str| {
        let output = Command::new("node")
            .current_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/../.."))
            .arg("packages/plugins/runtime-native/test/selection-worker.mjs")
            .arg(&path)
            .arg(action)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
    };
    worker("write");
    let who = scope();
    {
        let mut records = store(&path);
        let id = ever_zero_agent::mounts::ToolMountId {
            name: "staff".into(),
            extension: "books".into(),
            revision: "v1".into(),
        };
        let key = id.state_prefix(&who, "s").unwrap() + "bookmark";
        let record = records.get(&key).unwrap().unwrap();
        assert_eq!(record.value, "chapter-1");
        assert!(matches!(
            records.put(Write {
                key: &key,
                value: "chapter-2",
                expected: Some(&record.version),
            }),
            Ok(ever_zero_agent::records::Written::Updated(_))
        ));
    }
    let ctx = reader(&who);
    let cache = SelectionCache::new(store(&path), "blue").unwrap();
    let data = cache.read(ctx, BOOKS, fresh).unwrap();
    assert_eq!(data["area"], "北");
    assert_eq!(data["open"], true);
    let own = SelectionCache::new(
        SqliteRecords::new(Connection::open_in_memory().unwrap(), "inputs").unwrap(),
        "blue",
    )
    .unwrap();
    assert_eq!(
        own.read(ctx, BOOKS, |id| Ok(json!(id))).unwrap(),
        data["operation"]
    );
    let selected = cache.catalog(ctx, BOOKS, entries(), |_| panic!()).unwrap();
    assert_eq!(selected.len(), 1);
    assert_eq!(selected[0].name, "atlas.lookup");
    let turn = SelectionKey {
        name: "current",
        lifetime: Lifetime::Turn,
        ..BOOKS
    };
    assert_eq!(cache.read(ctx, turn, fresh).unwrap(), 1);
    let second = Caller {
        receipt: "two",
        ..ctx
    };
    let revision = SelectionKey {
        revision: "b",
        ..BOOKS
    };
    cache
        .read(second, revision, |_| Ok(json!({"entries":[42,null,"🚲"]})))
        .unwrap();
    cache.read(second, turn, |_| Ok(json!(2))).unwrap();
    cache
        .catalog(second, revision, entries(), |_| {
            Ok(vec!["loans.lookup".into()])
        })
        .unwrap();
    drop(cache);
    worker("read");
}
