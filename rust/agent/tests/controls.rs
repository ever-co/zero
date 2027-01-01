//! Shared JSON vectors for 070. No storage or service feature is required.
use ever_zero_agent::controls::*;
use serde::Deserialize;
use std::{cell::Cell, collections::BTreeMap};

#[derive(Deserialize)]
struct Fixture {
    scope: ReleaseScope,
    table: Vec<Setting>,
    cases: Vec<Case>,
}
#[derive(Deserialize)]
struct Case {
    name: String,
    values: BTreeMap<String, Value>,
    expected: Snapshot,
}
fn fixture() -> Fixture {
    serde_json::from_str(include_str!(
        "../../../docs/specs/070-release-controls/decisions.json"
    ))
    .unwrap()
}

struct Down(Cell<usize>);
impl ReleaseSource for Down {
    fn read(&self, _: &Setting, _: &ReleaseScope) -> Result<Option<Value>, ReadError> {
        self.0.set(self.0.get() + 1);
        Err(ReadError::Unavailable)
    }
}

#[test]
fn shared_snapshots_never_expose_targeting() {
    let f = fixture();
    let down = Down(Cell::new(0));
    for case in f.cases {
        let source: &dyn ReleaseSource = if case.name == "unavailable" {
            &down
        } else {
            &case.values
        };
        let sources = BTreeMap::from([("config", source), ("flags", source)]);
        let result =
            evaluate_release(&f.table, &f.scope, &sources, || case.name == "cancelled").unwrap();
        assert_eq!(result, case.expected, "{}", case.name);
        assert!(
            !serde_json::to_string(&result)
                .unwrap()
                .contains(f.scope.targeting_key.as_ref().unwrap())
        );
    }
    assert_eq!(down.0.get(), 3);
}

#[test]
fn reject_invalid_plan_before_work_and_stop_on_cancellation() {
    let mut f = fixture();
    let down = Down(Cell::new(0));
    let sources = BTreeMap::from([
        ("config", &down as &dyn ReleaseSource),
        ("flags", &down as &dyn ReleaseSource),
    ]);
    f.table[2].key = "layout".to_string();
    assert_eq!(
        evaluate_release(&f.table, &f.scope, &sources, || false),
        Err(InvalidRelease)
    );
    f.table[2].key = "rounds".to_string();
    f.table[2].fallback = Value::Integer(6);
    assert_eq!(
        evaluate_release(&f.table, &f.scope, &sources, || false),
        Err(InvalidRelease)
    );
    assert_eq!(down.0.get(), 0);
    f.table[2].fallback = Value::Integer(3);
    let result = evaluate_release(&f.table, &f.scope, &sources, || down.0.get() > 0).unwrap();
    assert!(result.values().all(|d| d.reason == Reason::Cancelled));
    assert_eq!(down.0.get(), 1);
}
