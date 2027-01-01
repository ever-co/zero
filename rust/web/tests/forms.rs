//! 058 FR-008. Exercise identical browser wire values and declarations in both hosts.
use ever_zero_web::forms::parse_action_form;
use std::collections::BTreeMap;

#[test]
fn scalar_form_wire_contract() {
    type Case<'a> = (String, Vec<&'a str>, Option<BTreeMap<String, String>>);
    let cases: Vec<Case<'_>> = serde_json::from_str(include_str!(
        "../../../docs/specs/058-portable-web/forms-v1.json"
    ))
    .unwrap();
    for (wire, fields, expected) in cases {
        assert_eq!(
            parse_action_form(wire.as_bytes(), &fields),
            expected,
            "{wire:?}"
        );
    }
}

#[test]
fn admission_limits() {
    let wire = format!("a={}", "x".repeat(32_766));
    assert_eq!(
        parse_action_form(wire.as_bytes(), &["a"]).unwrap()["a"].len(),
        32_766
    );
    assert!(parse_action_form(format!("{wire}x").as_bytes(), &["a"]).is_none());
    assert!(parse_action_form(&[97, 61, 255], &["a"]).is_none());
    let keys: Vec<_> = (0..33).map(|i| format!("x{i}")).collect();
    let wire = keys
        .iter()
        .map(|k| format!("{k}="))
        .collect::<Vec<_>>()
        .join("&");
    assert!(
        parse_action_form(
            wire.as_bytes(),
            &keys.iter().map(String::as_str).collect::<Vec<_>>()
        )
        .is_none()
    );
}
