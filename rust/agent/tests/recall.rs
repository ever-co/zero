#![cfg(feature = "recall")]

use ever_zero_agent::{
    Scope,
    recall::{Failure, Provider, Search, namespace},
};
use serde_json::{Value, json};
use std::time::{Duration, Instant};

const TIME: Duration = Duration::from_secs(3);

#[test]
fn shared_wire_cases() {
    let source = include_str!("../../../docs/specs/064-scoped-recall/providers-v1.json");
    let raw: Value = serde_json::from_str(source).unwrap();
    let identity = &raw["identity"];
    let owner = Scope::new(
        identity[0].as_str().unwrap(),
        identity[1].as_str().unwrap(),
        identity[2].as_str().unwrap(),
    )
    .unwrap();
    let partition = namespace(&owner).unwrap();
    assert_eq!(partition, raw["owner"]);
    assert_ne!(
        partition,
        namespace(&Scope::new("library", "other", "zoë").unwrap()).unwrap()
    );
    let fixture: Value = serde_json::from_str(&source.replace("{owner}", &partition)).unwrap();
    for row in fixture["cases"].as_array().unwrap() {
        let kind = row[0].as_str().unwrap();
        let provider = match kind {
            "mem0" => Provider::Mem0,
            "supermemory" => Provider::Supermemory,
            "hindsight" => Provider::Hindsight,
            _ => panic!(),
        };
        let request = &fixture["providers"][kind];
        let search = Search {
            scope: &owner,
            provider,
            query: fixture["query"].as_str().unwrap(),
            limit: 2,
        };
        let mut grants = 0;
        let result = search.run(
            TIME,
            |s, _| {
                grants += 1;
                assert_eq!(s.scope.tenant(), "north/team");
                true
            },
            |secret, _| {
                assert_eq!(secret, request["secret"]);
                Some("private-test-key".into())
            },
            |post| {
                assert_eq!(post.url, request["url"]);
                assert_eq!(post.scheme, request["scheme"]);
                assert_eq!(post.key, "private-test-key");
                assert_eq!(post.body, request["body"]);
                assert!(post.deadline > Instant::now());
                assert_eq!(post.max_bytes, 131072);
                Ok(serde_json::to_vec(&json!({"results":row[1]})).unwrap())
            },
        );
        match row[2].as_str() {
            Some("scope") => assert!(matches!(result, Err(Failure::Scope))),
            Some("response") => assert!(matches!(result, Err(Failure::Response))),
            None => {
                let hits = result.unwrap();
                assert_eq!(grants, 3);
                assert_eq!(
                    hits.iter().map(|h| h.score).collect::<Vec<_>>(),
                    serde_json::from_value::<Vec<f64>>(row[2].clone()).unwrap()
                );
                if let Some(first) = hits.first() {
                    assert_eq!(
                        first.source,
                        ever_zero_agent::recall::Source::Remote(provider)
                    );
                    assert_eq!(first.id, "one");
                    assert_eq!(first.text, "Green");
                }
            }
            _ => panic!(),
        }
    }
}

#[test]
fn checks_each_disclosure_and_bounds_the_transport() {
    let owner = Scope::new("library", "a", "b").unwrap();
    let search = Search {
        scope: &owner,
        provider: Provider::Hindsight,
        query: "tea",
        limit: 1,
    };
    for revoke in 1..=3 {
        let mut count = 0;
        let result = search.run(
            TIME,
            |_, _| {
                count += 1;
                count < revoke
            },
            |_, _| {
                assert!(revoke > 1);
                Some("test-key".into())
            },
            |_| {
                assert_eq!(revoke, 3);
                Ok(br#"{"results":[]}"#.to_vec())
            },
        );
        assert!(matches!(result, Err(Failure::Denied)));
    }
    for bytes in [
        vec![b' '; 131073],
        vec![255],
        br#"{"results":false}"#.to_vec(),
    ] {
        let value = search.run(
            TIME,
            |_, _| true,
            |_, _| Some("test-key".into()),
            |_| Ok(bytes),
        );
        assert!(matches!(value, Err(Failure::Response)));
    }
    let invalid = Search {
        limit: 21,
        ..search
    };
    assert!(matches!(
        invalid.run(TIME, |_, _| panic!(), |_, _| panic!(), |_| panic!()),
        Err(Failure::Request)
    ));
}
