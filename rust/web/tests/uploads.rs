//! 058 FR-011. These byte cases also run in the TypeScript action adapter.
#![cfg(feature = "conversation")]
use ever_zero_web::uploads::parse_conversation_form;
use serde::Deserialize;
use serde_json::{Value, json};

const MEDIA: &str = "multipart/form-data; boundary=\"Desk\"";

#[derive(Deserialize)]
struct Case {
    name: String,
    wire: String,
    expected: Value,
}
fn cases() -> Vec<Case> {
    serde_json::from_str(include_str!(
        "../../../docs/specs/058-portable-web/uploads-v1.json"
    ))
    .unwrap()
}

#[test]
fn shared_form_cases() {
    for case in cases() {
        let form = parse_conversation_form(MEDIA, case.wire.as_bytes());
        let actual = form
            .map(|form| {
                let files: Vec<_> = form
                    .files
                    .iter()
                    .map(|f| {
                        (
                            f.filename,
                            f.media_type,
                            std::str::from_utf8(f.data).unwrap(),
                        )
                    })
                    .collect();
                let mut value = json!({"message":form.message, "files":files});
                if let Some(p) = form.proof {
                    value["proof"] = json!({"csrf":p.csrf,"key":p.key});
                }
                value
            })
            .unwrap_or(Value::Null);
        assert_eq!(actual, case.expected, "{}", case.name);
    }
}

#[test]
fn binary_and_file_budget() {
    let source = &cases()[0].wire;
    let file = |count| source.replace("oak", &"x".repeat(count)).into_bytes();
    assert!(parse_conversation_form(MEDIA, &file(65_536)).is_some());
    assert!(parse_conversation_form(MEDIA, &file(65_537)).is_none());
    let mut invalid = file(2);
    invalid[source.find("oak").unwrap()] = 255;
    assert!(parse_conversation_form(MEDIA, &invalid).is_none());
    assert!(parse_conversation_form(&format!("{MEDIA}; boundary=Desk"), &file(2)).is_none());
}
