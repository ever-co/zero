//! 063 T026. Match the TypeScript review, budget and completion cases.
#![cfg(feature = "catalog")]

use ever_zero_agent::programs::{ProgramError, ProgramMode, ProgramPolicy, completed_value};
use serde_json::{Value, json};

fn fixture() -> Value {
    serde_json::from_str(include_str!(
        "../../../packages/runtime/test/programs-v1.json"
    ))
    .unwrap()
}

#[test]
fn shared_reviews() {
    for case in fixture()["reviews"].as_array().unwrap() {
        let review = &case["review"];
        let inventory = case.get("inventory");
        let policy = ProgramPolicy::compile(review, inventory);
        let Some(approved) = case["approved"].as_array() else {
            assert!(matches!(policy, Err(ProgramError::InvalidReview)), "{case}");
            continue;
        };
        let policy = policy.unwrap();
        let mode = match policy.mode() {
            ProgramMode::Foreground => "foreground",
            ProgramMode::Background => "background",
            ProgramMode::Catalog => "catalog",
        };
        assert_eq!(review["mode"], mode);
        assert_eq!(review["childLimit"], policy.child_limit());
        assert!(!policy.allows("unlisted"));
        let mut direct = Vec::new();
        if let Some(items) = inventory {
            for item in items.as_array().unwrap() {
                let name = item.as_str().unwrap();
                assert_eq!(policy.allows(name), approved.contains(item));
                if !approved.contains(item) {
                    direct.push(name);
                }
            }
        }
        direct.sort_unstable();
        assert_eq!(policy.direct_only().collect::<Vec<_>>(), direct);
        let mut run = policy.start();
        for _ in 0..policy.child_limit() {
            assert!(run.take_child());
        }
        assert!(!run.take_child());
        assert!(!run.take_child());
        assert!(policy.start().take_child());
    }
}

#[test]
fn names_and_capacity() {
    fn compile(names: &Value) -> Result<ProgramPolicy, ProgramError> {
        let review = json!({"mode":"catalog","childLimit":1,"program":names,"directOnly":[]});
        ProgramPolicy::compile(&review, Some(names))
    }
    let data = fixture();
    for name in data["names"].as_array().unwrap() {
        assert!(
            compile(&json!([name]))
                .unwrap()
                .allows(name.as_str().unwrap())
        );
    }
    for name in data["invalidNames"].as_array().unwrap() {
        assert!(compile(&json!([name])).is_err());
    }
    let mut names: Vec<_> = (0..512).map(|i| format!("tool{i}")).collect();
    let policy = compile(&json!(names)).unwrap();
    names.push("new".into());
    assert!(!policy.allows("new"));
    assert!(compile(&json!(names)).is_err());
}

#[test]
fn shared_receipts() {
    for case in fixture()["receipts"].as_array().unwrap() {
        let receipt = &case["receipt"];
        let outcome = completed_value(receipt, case["expected"].as_u64().unwrap() as usize);
        if case["valid"] == true {
            assert_eq!(outcome.unwrap(), &receipt["result"]);
        } else {
            assert_eq!(outcome, Err(ProgramError::Incomplete), "{case}");
        }
    }
}
