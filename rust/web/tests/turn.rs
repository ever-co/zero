//! Shared TypeScript and Rust settlement cases, spec 059 FR-001..002.
use ever_zero_web::turn::*;

fn receipt() -> TurnReceipt {
    TurnReceipt {
        version: 1,
        tenant_id: "tenant".into(),
        session_id: "session".into(),
        turn_id: "turn".into(),
        delivery_id: "delivery".into(),
    }
}

fn run(after: &str, frames: &str, progress: &mut Vec<String>) -> Result<String, TurnProtocolError> {
    let cursor = (after != "-").then(|| after.parse().unwrap());
    let mut consumer = TurnConsumer::new(receipt(), cursor)?;
    for item in frames.split_ascii_whitespace().filter(|s| *s != "-") {
        let mut fields = item.split(':');
        let sequence = fields.next().unwrap().parse().unwrap();
        let kind = fields.next().unwrap();
        let arg = fields.next().unwrap_or_default().to_owned();
        let event = match kind {
            "text" => TurnEvent::Text(arg),
            "tool" => TurnEvent::Tool(arg),
            "result" => TurnEvent::Result(arg),
            "completed" => TurnEvent::Completed,
            "paused" => TurnEvent::Paused(arg),
            "cancelled" => TurnEvent::Cancelled,
            "failed" => TurnEvent::Failed,
            _ => panic!("unknown event {item}"),
        };
        let mut scope = receipt();
        match fields.next() {
            Some("tenant") => scope.tenant_id.push('2'),
            Some("session") => scope.session_id.push('2'),
            Some("turn") => scope.turn_id.push('2'),
            Some("delivery") => scope.delivery_id.push('2'),
            Some("version") => scope.version = 2,
            Some(other) => panic!("unknown scope {other}"),
            None => (),
        }
        match consumer.push(TurnFrame {
            receipt: &scope,
            sequence,
            event,
        }) {
            Ok(Some(TurnProgress::Text(text))) => progress.push(format!("text:{text}")),
            Ok(Some(TurnProgress::Tool(name))) => progress.push(format!("tool:{name}")),
            Ok(None) => (),
            Err(err) => {
                assert_eq!(consumer.finish(), Err(TurnProtocolError::Closed));
                return Err(err);
            }
        }
    }
    Ok(match consumer.finish()? {
        TurnSettlement::Completed(value) => format!("completed:{value}"),
        TurnSettlement::Paused(id) => format!("paused:{id}"),
        TurnSettlement::Cancelled => "cancelled".into(),
        TurnSettlement::Failed => "failed".into(),
    })
}

#[test]
fn turn_v1() {
    let vectors = include_str!("../../../packages/runtime/test/fixtures/turn-v1.tsv");
    let mut count = 0;
    for row in vectors.lines().skip(1) {
        let columns = row.split('\t').collect::<Vec<_>>();
        let [name, after, events, shown, expected] = columns[..] else {
            panic!("bad fixture {row}")
        };
        let mut progress = Vec::new();
        let outcome = run(after, events, &mut progress).unwrap_or_else(|e| format!("error:{e}"));
        assert_eq!(outcome, expected, "{name}");
        let display = if progress.is_empty() {
            "-".into()
        } else {
            progress.join(",")
        };
        assert_eq!(display, shown, "{name}");
        count += 1;
    }
    assert!(count >= 26);
}
