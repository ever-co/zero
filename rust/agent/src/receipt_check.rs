//! 059 FR-012..013. Release checks for two reads of one authorized session.
use crate::{ConversationView, ProgressStatus, TurnView};
use std::collections::{BTreeMap, BTreeSet};

/// One observation per accepted receipt. No observation authorizes a retry.
#[derive(Clone, Copy, Debug, Eq, PartialEq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ReceiptCheck {
    Stable,
    Settled,
    Open,
    Changed,
    Ambiguous,
    Missing,
    Unverified,
}

fn blank(id: &str) -> bool {
    id.chars().all(|c| c.is_whitespace() || c == '\u{feff}')
}

fn open(turn: &TurnView) -> bool {
    matches!(
        turn.status,
        ProgressStatus::Running | ProgressStatus::AwaitingInput
    )
}

fn duplicates<'a>(ids: impl Iterator<Item = &'a str>) -> BTreeSet<&'a str> {
    let mut seen = BTreeSet::new();
    ids.filter(|id| !seen.insert(*id)).collect()
}

fn index(turns: &[TurnView]) -> BTreeMap<&str, Result<&TurnView, ReceiptCheck>> {
    let split = duplicates(turns.iter().map(|t| t.turn_id.as_str()));
    let repeated = duplicates(
        turns
            .iter()
            .flat_map(|t| t.receipts.iter().map(String::as_str)),
    );
    let mut owners = BTreeMap::new();
    for t in turns {
        let owner = if split.contains(t.turn_id.as_str())
            || t.receipts.iter().any(|id| repeated.contains(id.as_str()))
        {
            Err(ReceiptCheck::Ambiguous)
        } else if blank(&t.turn_id)
            || t.receipts.iter().any(|id| blank(id))
            || t.status == ProgressStatus::Missing
            || (t.status == ProgressStatus::Completed && t.text.as_deref().is_none_or(blank))
        {
            Err(ReceiptCheck::Unverified)
        } else {
            Ok(t)
        };
        for id in &t.receipts {
            owners.insert(id.as_str(), owner);
        }
    }
    owners
}

fn compare(a: &TurnView, b: &TurnView) -> ReceiptCheck {
    use ReceiptCheck::*;
    if a.receipts != b.receipts {
        return Changed;
    }
    if open(a) {
        return if open(b) { Open } else { Settled };
    }
    if a.status != b.status || (a.status == ProgressStatus::Completed && a.text != b.text) {
        return Changed;
    }
    Stable
}

fn check(before: &[TurnView], after: &[TurnView], accepted: &[&str]) -> Vec<ReceiptCheck> {
    use ReceiptCheck::*;
    let previous = index(before);
    let current = index(after);
    let repeated = duplicates(accepted.iter().copied());
    let mut groups = BTreeMap::new();
    accepted
        .iter()
        .map(|&id| {
            if blank(id) {
                return Unverified;
            }
            let pair = (previous.get(id), current.get(id));
            if repeated.contains(id) {
                return Ambiguous;
            }
            match pair {
                (Some(Err(Ambiguous)), _) | (_, Some(Err(Ambiguous))) => Ambiguous,
                (Some(Ok(_)), None) => Missing,
                (Some(Ok(a)), Some(Ok(b))) if a.turn_id != b.turn_id => Changed,
                (Some(Ok(a)), Some(Ok(b))) => {
                    *groups.entry(&a.turn_id).or_insert_with(|| compare(a, b))
                }
                _ => Unverified,
            }
        })
        .collect()
}

/// Compare authorized snapshots in accepted order without retaining any private content.
/// The caller verifies the session binding on both reads, including the deployment prefix.
pub fn compare_receipts(
    before: &ConversationView,
    after: &ConversationView,
    accepted: &[&str],
) -> Vec<ReceiptCheck> {
    check(before.turns(), after.turns(), accepted)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    #[test]
    fn release_receipt_cases() {
        let v: Value = serde_json::from_str(include_str!(
            "../../../docs/specs/059-agent-operations/receipt-check-v1.json"
        ))
        .unwrap();
        let turns = |ids: &Value| {
            ids.as_array()
                .unwrap()
                .iter()
                .map(|id| {
                    let item = &v["turns"][id.as_str().unwrap()];
                    let status = match item["status"].as_str().unwrap() {
                        "running" => ProgressStatus::Running,
                        "awaiting-input" => ProgressStatus::AwaitingInput,
                        "completed" => ProgressStatus::Completed,
                        "failed" => ProgressStatus::Failed,
                        "cancelled" => ProgressStatus::Cancelled,
                        _ => panic!("invalid test status"),
                    };
                    TurnView {
                        turn_id: item["turnId"].as_str().unwrap().into(),
                        receipts: serde_json::from_value(item["receipts"].clone()).unwrap(),
                        status,
                        text: item["text"].as_str().map(String::from),
                        message: String::from("private input"),
                        files: vec![],
                        preview: None,
                        tool_calls: None,
                        prompt: None,
                        can_steer: false,
                    }
                })
                .collect::<Vec<_>>()
        };
        for case in v["cases"].as_array().unwrap() {
            let receipts = case["accepted"]
                .as_array()
                .unwrap()
                .iter()
                .map(|s| s.as_str().unwrap())
                .collect::<Vec<_>>();
            let report = check(&turns(&case["before"]), &turns(&case["after"]), &receipts);
            assert_eq!(
                serde_json::to_value(report).unwrap(),
                case["expected"],
                "{case}"
            );
        }
    }
}
