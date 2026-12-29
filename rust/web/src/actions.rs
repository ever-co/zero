//! Admission for one host-owned mutation (§7, §10, spec 058 FR-004).
//! The host supplies a canonical expected origin, verified identity and a session-bound CSRF result.
//! A 200 permits schema validation, never unconditional execution.

pub struct ActionIdentity<'a> {
    pub tenant_id: &'a str,
    pub principal_id: &'a str,
    pub grants: &'a [&'a str],
}

pub struct ActionAuthorization<'a> {
    pub method: &'a str,
    pub expected_origin: &'a str,
    pub origin: Option<&'a str>,
    pub action: &'a str,
    pub identity: Option<ActionIdentity<'a>>,
    pub csrf_verified: bool,
    pub idempotency_key: Option<&'a str>,
}

fn identifier(value: &str) -> bool {
    !value.is_empty() && !value.bytes().any(|b| b <= b' ' || b == 127)
}

pub fn authorize_action(input: &ActionAuthorization<'_>) -> u16 {
    if input.method != "POST" {
        return 405;
    }
    if matches!(input.expected_origin, "" | "null") || input.origin != Some(input.expected_origin) {
        return 403;
    }
    let Some(identity) = &input.identity else {
        return 401;
    };
    if !identifier(identity.tenant_id) || !identifier(identity.principal_id) {
        return 401;
    }
    if !identifier(input.action) || !identity.grants.contains(&input.action) || !input.csrf_verified
    {
        return 403;
    }
    let key = input.idempotency_key.unwrap_or_default();
    if !(1..=128).contains(&key.len())
        || !key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._:-".contains(&b))
    {
        return 400;
    }
    200
}

#[cfg(test)]
mod tests {
    use super::*;
    const VECTORS: &str = include_str!("../../../packages/runtime/test/fixtures/action-v1.tsv");

    #[test]
    fn action_v1() {
        let mut count = 0;
        for row in VECTORS.lines().skip(1) {
            let fields: Vec<_> = row.split('\t').collect();
            let [
                name,
                method,
                origin,
                tenant,
                principal,
                grants,
                csrf,
                key,
                status,
            ] = fields[..]
            else {
                panic!("invalid action-v1 row {row}")
            };
            let granted: Vec<_> = grants.split(',').filter(|v| *v != "-").collect();
            let input = ActionAuthorization {
                method,
                expected_origin: "https://app.test",
                origin: (origin != "-").then_some(origin),
                action: "save",
                identity: (principal != "-" || tenant != "-").then_some(ActionIdentity {
                    tenant_id: if tenant == "-" { "" } else { tenant },
                    principal_id: if principal == "-" { "" } else { principal },
                    grants: &granted,
                }),
                csrf_verified: csrf == "1",
                idempotency_key: (key != "-").then_some(key),
            };
            assert_eq!(authorize_action(&input).to_string(), status, "{name}");
            count += 1;
        }
        assert!(count >= 23);
    }
}
