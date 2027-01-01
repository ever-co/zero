//! 058 FR-008. Decode scalar HTML form fields before applying the application policy.
use std::collections::{BTreeMap, BTreeSet};

fn decode(raw: &[u8]) -> Option<String> {
    let mut out = Vec::with_capacity(raw.len());
    let mut bytes = raw.iter().copied();
    while let Some(byte) = bytes.next() {
        out.push(match byte {
            b'+' => b' ',
            b'%' => {
                let hi = char::from(bytes.next()?).to_digit(16)?;
                let lo = char::from(bytes.next()?).to_digit(16)?;
                u8::try_from(hi * 16 + lo).ok()?
            }
            other => other,
        });
    }
    if out.contains(&0) {
        return None;
    }
    String::from_utf8(out).ok()
}

/// Check method, origin, content type and the size of the original request in the host.
pub fn parse_action_form(body: &[u8], fields: &[&str]) -> Option<BTreeMap<String, String>> {
    if !(1..=32_768).contains(&body.len())
        || !(1..=32).contains(&fields.len())
        || !body.iter().all(u8::is_ascii_graphic)
    {
        return None;
    }
    let mut expected = BTreeSet::new();
    for &name in fields {
        if name.len() > 64
            || !name.as_bytes().first().is_some_and(u8::is_ascii_alphabetic)
            || !name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
            || !expected.insert(name)
        {
            return None;
        }
    }
    let mut values = BTreeMap::new();
    for pair in body.split(|&byte| byte == b'&') {
        let split = pair.iter().position(|&b| b == b'=')?;
        let key = decode(&pair[..split])?;
        if !expected.remove(key.as_str()) {
            return None;
        }
        values.insert(key, decode(&pair[split + 1..])?);
    }
    expected.is_empty().then_some(values)
}
