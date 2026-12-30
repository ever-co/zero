//! 071 T001–003. No user fields cross the local measurement boundary.
use ever_zero_agent::{MemoryStore, Runtime, Scope, Turn, telemetry::*};
use serde::Deserialize;
use std::time::Duration;

#[derive(Deserialize)]
struct Row {
    operation: Operation,
    outcome: Outcome,
    latency: Latency,
    ms: u64,
}

#[test]
fn shared_wire_and_closed_values() {
    let rows: Vec<Row> = serde_json::from_str(include_str!(
        "../../../docs/specs/071-operational-telemetry/events.json"
    ))
    .unwrap();
    assert_eq!(rows.len(), 25);
    for row in rows {
        let event = Observation::new(row.operation, row.outcome, Duration::from_millis(row.ms));
        assert_eq!(event.latency, row.latency);
        assert_eq!(
            serde_json::from_value::<Observation>(serde_json::to_value(event).unwrap()).unwrap(),
            event
        );
    }
    assert!(
        serde_json::from_str::<Observation>(
            r#"{"operation":"private","outcome":"ok","latency":"under_100ms"}"#
        )
        .is_err()
    );
}

#[test]
fn a_full_or_closed_sink_never_replays_a_conversation() {
    let (mut meter, reader) = Measurements::bounded(1).unwrap();
    let host = Runtime::new(
        |_: Turn<'_>| Ok("private reply".to_owned()),
        MemoryStore::default(),
    );
    let owner = Scope::new("desk", "org", "private").unwrap();
    host.open(&owner, "session").unwrap();
    let result = meter
        .reply(Operation::ConversationSend, || {
            host.send(&owner, "session", "private question", "key")
        })
        .unwrap();
    assert_eq!(result.text.as_deref(), Some("private reply"));
    let fail = || Err("private failure");
    assert_eq!(
        meter.reply(Operation::ConversationSend, fail),
        Err("private failure")
    );
    assert_eq!(meter.dropped(), 1);
    let event = reader.try_recv().unwrap();
    assert_eq!(event.outcome, Outcome::Completed);
    assert!(!serde_json::to_string(&event).unwrap().contains("private"));
    drop(reader);
    assert_eq!(
        meter.reply(Operation::ConversationSend, fail),
        Err("private failure")
    );
    assert_eq!(meter.dropped(), 2);
}
