//! Outcome, budget, cancellation and cleanup gates. Spec 059 FR-006.
use ever_zero_agent::{
    ExtractiveAgent, MemoryStore, Reply, Runtime, Scope, Status,
    evaluations::{Case, Failure, Session, Unavailable, Usage, evaluate, evaluate_native},
};
use serde_json::{Value, json};
use std::cell::Cell;

const FIXTURE: &str =
    include_str!("../../../docs/specs/059-agent-operations/conversation-cases-v1.json");
const GOLDEN: &str =
    include_str!("../../../docs/specs/059-agent-operations/conversation-report-v1.json");

#[test]
fn same_library_results() {
    let runtime = Runtime::new(
        ExtractiveAgent::new([
            "The reading room opens at nine.",
            "The garden closes at sunset.",
        ]),
        MemoryStore::default(),
    );
    let scope = Scope::new("library", "blue", "operator-91").unwrap();
    let cases: Vec<Case> = serde_json::from_str(FIXTURE).unwrap();
    let report = evaluate_native(&cases, &runtime, &scope).unwrap();
    let expected: Value = serde_json::from_str(GOLDEN).unwrap();
    assert_eq!(serde_json::to_value(&report).unwrap(), expected);
    assert_eq!(
        report.junit(),
        r#"<testsuite name="conversations" tests="3" failures="1"><testcase name="case-1"></testcase><testcase name="case-2"><failure type="content" message="turn 1"/></testcase><testcase name="case-3"></testcase></testsuite>"#
    );
}

struct Meter<'a> {
    closes: &'a Cell<usize>,
    sends: &'a Cell<usize>,
    reads: &'a Cell<usize>,
    bad_close: bool,
}

impl Session for Meter<'_> {
    fn send(&mut self, _message: &str, key: &str) -> Result<Reply, Unavailable> {
        assert!(!key.is_empty());
        self.sends.set(self.sends.get() + 1);
        Ok(Reply {
            receipt: "private".into(),
            status: Status::Completed,
            text: Some("confidential".into()),
        })
    }
    fn usage(&mut self) -> Result<Usage, Unavailable> {
        self.reads.set(self.reads.get() + 1);
        Ok(Usage {
            input_tokens: Some(5),
            output_tokens: Some(1),
            cost_micros: None,
        })
    }
    fn close(self) -> Result<(), Unavailable> {
        self.closes.set(self.closes.get() + 1);
        if self.bad_close {
            Err(Unavailable)
        } else {
            Ok(())
        }
    }
}

#[test]
fn usage_and_recovery() {
    let closes = Cell::new(0);
    let sends = Cell::new(0);
    let reads = Cell::new(0);
    let turn = json!({"message":"sensitive question","equals":"confidential"});
    let cases: Vec<Case> = serde_json::from_value(json!([
        {"turns":[turn,turn],"limits":{"inputTokens":5,"outputTokens":1}},
        {"turns":[turn],"limits":{"inputTokens":4}},
        {"turns":[turn],"limits":{"costMicros":0}},
        {"turns":[{"message":"sensitive question","equals":"confidential","recover":true}]}
    ]))
    .unwrap();
    let open = || {
        Ok(Meter {
            closes: &closes,
            sends: &sends,
            reads: &reads,
            bad_close: false,
        })
    };
    let report = evaluate(&cases, open, || false).unwrap();
    assert_eq!((report.passed, report.failed), (1, 3));
    assert_eq!(report.cases[1].failure, Some(Failure::Budget));
    assert_eq!(report.cases[2].failure, Some(Failure::Usage));
    assert_eq!(report.cases[3].failure, Some(Failure::Recovery));
    assert_eq!((closes.get(), sends.get(), reads.get()), (4, 5, 3));
    let out = serde_json::to_string(&report).unwrap() + &report.junit();
    for term in ["confidential", "sensitive", "private"] {
        assert!(!out.contains(term));
    }
    let report = evaluate(
        &cases[..1],
        || {
            Ok(Meter {
                bad_close: true,
                ..open()?
            })
        },
        || sends.get() > 5,
    )
    .unwrap();
    assert_eq!(report.cases[0].failure, Some(Failure::Cancelled));
    assert!(report.cases[0].cleanup_failed);
    assert_eq!(closes.get(), 5);
}

#[test]
fn reject_before_open() {
    let cases: Vec<Case> = serde_json::from_value(json!([
        {"turns":[{"message":"first","includes":["yes"]}]},
        {"turns":[{"message":"later","includes":["yes","yes"]}]}
    ]))
    .unwrap();
    assert!(evaluate::<Meter>(&cases, || panic!("opened"), || false).is_err());
    for bad in [
        json!({"turns":[],"endpoint":"other"}),
        json!({"turns":[],"limits":{"costMicros":null}}),
        json!({"turns":[{"message":"case","equals":null}]}),
    ] {
        assert!(serde_json::from_value::<Case>(bad).is_err());
    }
}
