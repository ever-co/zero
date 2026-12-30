#![cfg(feature = "recall")]

use ever_zero_agent::{
    Scope,
    recall::{Failure, LocalIndex, Note, Source},
};
use serde_json::Value;

#[test]
fn shared_local_search() {
    let owner = Scope::new("desk", "one", "reader").unwrap();
    let other = Scope::new("desk", "two", "reader").unwrap();
    let fixture: Value = serde_json::from_str(include_str!(
        "../../../docs/specs/064-scoped-recall/ranking-v1.json"
    ))
    .unwrap();
    let notes = fixture["notes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|row| Note {
            owner: if row.get(2).is_none() { &owner } else { &other },
            id: row[0].as_str().unwrap(),
            text: row[1].as_str().unwrap(),
        })
        .collect::<Vec<_>>();
    let index = LocalIndex::new(&owner, &notes).unwrap();
    for row in fixture["cases"].as_array().unwrap() {
        let query = row[0].as_str().unwrap();
        let limit = row[1].as_u64().unwrap() as usize;
        let hits = index.search(&owner, query, limit, |_, _, _| true).unwrap();
        let expected = row[2].as_array().unwrap();
        assert_eq!(hits.len(), expected.len(), "{query}");
        for (result, test) in hits.iter().zip(expected) {
            assert_eq!(result.source, Source::Lexical);
            assert_eq!(result.id, test[0]);
            assert_eq!(result.score, test[1].as_f64().unwrap());
        }
    }
    assert!(matches!(
        index.search(&other, "tea", 3, |_, _, _| panic!()),
        Err(Failure::Denied)
    ));
    let mut lookups = 0;
    assert!(matches!(
        index.search(&owner, "tea", 3, |_, _, _| {
            lookups += 1;
            lookups == 1
        }),
        Err(Failure::Denied)
    ));
    assert_eq!(lookups, 2);
    for (q, n) in [("", 1), ("tea", 21), ("tea", 0), (&"é".repeat(1025), 2)] {
        assert!(matches!(
            index.search(&owner, q, n, |_, _, _| panic!()),
            Err(Failure::Request)
        ));
    }
    let note = || Note {
        owner: &owner,
        id: "c",
        text: "tea",
    };
    assert!(matches!(
        LocalIndex::new(&owner, &[note(), note()]),
        Err(Failure::Configuration)
    ));
}
