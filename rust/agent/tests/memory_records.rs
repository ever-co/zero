//! Spec 073 FR-007. The default agent crate can run without a database.
use ever_zero_agent::records::{MemoryRecords, RecordError, Records, Write, Written};

fn op<'a>(key: &'a str, value: &'a str, expected: Option<&'a str>) -> Write<'a> {
    Write {
        key,
        value,
        expected,
    }
}

#[test]
fn literal_prefixes_isolation_and_no_reuse_of_an_old_version() {
    let mut store = MemoryRecords::default();
    let other = MemoryRecords::default();
    assert!(store.batch(&[]).unwrap().is_empty());
    let keys = ["a_%📘", "a_%\u{e000}", "a_界", "aX", "A_%", "a_%"];
    store.batch(&keys.map(|key| op(key, "", None))).unwrap();
    assert_eq!(store.list("a_%").unwrap(), ["a_%", "a_%\u{e000}", "a_%📘"]);
    assert!(other.list("").unwrap().is_empty());
    assert_eq!(store.remove_prefix(""), Err(RecordError::Invalid));
    store.remove_prefix("a_%").unwrap();
    assert_eq!(store.list("").unwrap(), ["A_%", "aX", "a_界"]);
    let old = store.get("aX").unwrap().unwrap().version;
    store.remove("aX").unwrap();
    store.remove("aX").unwrap();
    let written = store
        .batch(&[
            op("aX", "new", Some(&old)),
            op("aX", "new", None),
            op("aX", "duplicate", None),
            op("aX", "stale", Some(&old)),
        ])
        .unwrap();
    assert!(matches!(
        written.as_slice(),
        [
            Written::Conflict,
            Written::Updated(_),
            Written::Conflict,
            Written::Conflict
        ]
    ));
    assert_ne!(store.get("aX").unwrap().unwrap().version, old);
}

#[test]
fn capacity_and_bad_batches_leave_all_versions_intact() {
    assert!(MemoryRecords::new(0, 1).is_err());
    assert!(MemoryRecords::new(7, 10001).is_err());
    let mut store = MemoryRecords::new(7, 2).unwrap();
    store.put(op("a", "界", None)).unwrap();
    let old = store.get("a").unwrap().unwrap().version;
    let change = op("a", "", Some(&old));
    assert_eq!(
        store.batch(&[change, op("b", "abcdef", None)]),
        Err(RecordError::Limit)
    );
    assert_eq!(
        store.batch(&[change, op("b", "", None), op("c", "", None)]),
        Err(RecordError::Limit)
    );
    assert_eq!(
        store.batch(&[change, op("", "", None)]),
        Err(RecordError::Invalid)
    );
    assert_eq!(store.batch(&[change; 1025]), Err(RecordError::Limit));
    assert_eq!(store.list("").unwrap(), ["a"]);
    let row = store.get("a").unwrap().unwrap();
    assert_eq!(row.version, old);
    assert_eq!(row.value, "界");
    let results = store
        .batch(&[change, change, op("b", "12345", None)])
        .unwrap();
    assert!(matches!(
        results.as_slice(),
        [Written::Updated(_), Written::Conflict, Written::Updated(_)]
    ));
    store.remove_prefix("b").unwrap();
    store.put(op("c", "12345", None)).unwrap();
    store.remove("a").unwrap();
    store.put(op("d", "", None)).unwrap();
    assert_eq!(store.list("").unwrap(), ["c", "d"]);
}

#[cfg(feature = "catalog")]
#[test]
fn private_inputs_without_a_database() {
    use ever_zero_agent::{
        Scope,
        catalog::Caller,
        selection::{Lifetime, SelectionCache, SelectionKey},
    };
    use serde_json::json;
    let owner = Scope::new("desk", "north", "reader").unwrap();
    let who = Caller {
        scope: &owner,
        session: "s",
        receipt: "t",
    };
    let binding = SelectionKey {
        name: "areas",
        revision: "1",
        lifetime: Lifetime::Session,
    };
    let cache = SelectionCache::new(MemoryRecords::default(), "blue").unwrap();
    cache.read(who, binding, |_| Ok(json!(["north"]))).unwrap();
    assert_eq!(
        cache.read(who, binding, |_| panic!()).unwrap(),
        json!(["north"])
    );
    let fresh = SelectionCache::new(MemoryRecords::default(), "blue").unwrap();
    assert_eq!(
        fresh.read(who, binding, |_| Ok(json!(["west"]))).unwrap(),
        json!(["west"])
    );
}
