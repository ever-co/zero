//! Ever Zero document host, contract v1 (§7, §10, spec 058).
//! The host owns authentication. Never pass token or cookie values into the policy.
#![forbid(unsafe_code)]

pub mod actions;
pub mod application;
#[cfg(feature = "page")]
pub mod assets;
#[cfg(feature = "sqlite")]
pub mod changes;
#[cfg(feature = "conversation")]
pub mod conversation;
pub mod discovery;
pub mod forms;
pub mod grounded;
#[cfg(feature = "http1")]
pub mod http1;
#[cfg(feature = "sqlite")]
pub mod ledger;
#[cfg(feature = "notices")]
pub mod notices;
#[cfg(feature = "page")]
pub mod page;
pub mod plan;
pub mod progressive;
pub mod routes;
pub mod site;
#[cfg(feature = "transfer")]
pub mod transfer;
pub mod turn;
#[cfg(feature = "conversation")]
pub mod uploads;

#[derive(Debug, Copy, Clone)]
pub struct WebRequest<'a> {
    pub method: &'a str,
    pub accept: Option<&'a str>,
    /// An authenticated session or the presence of a cookie or authorization header.
    pub credentials: bool,
    /// Host-defined cache isolation. Does not grant access.
    pub private_route: bool,
}

#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum Representation {
    Html,
    Json,
    Markdown,
}

impl Representation {
    pub fn media_type(self) -> &'static str {
        match self {
            Self::Html => "text/html",
            Self::Json => "application/json",
            Self::Markdown => "text/markdown",
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub struct WebDecision {
    pub status: u16,
    pub representation: Option<Representation>,
    pub send_body: bool,
    pub shared: bool,
}

impl WebDecision {
    /// Append Vary to any host-specific fields. The host can tighten cache-control further.
    pub fn headers(self) -> impl Iterator<Item = (&'static str, &'static str)> {
        [
            Some((
                "vary",
                "Accept, Accept-Language, User-Agent, Cookie, Authorization, X-Ever-Role",
            )),
            Some((
                "cache-control",
                if self.shared {
                    "no-cache"
                } else {
                    "private, no-store"
                },
            )),
            (self.status == 405).then_some(("allow", "GET, HEAD")),
            self.representation
                .map(|media| ("content-type", media.media_type())),
        ]
        .into_iter()
        .flatten()
    }

    fn reject(status: u16) -> Self {
        Self {
            status,
            representation: None,
            send_body: false,
            shared: false,
        }
    }
}

struct MediaRange<'a> {
    media: &'a str,
    weight: u16,
    charset: bool,
}

fn quality(value: &str) -> Option<u16> {
    let (whole, digits) = value.split_once('.').unwrap_or((value, ""));
    if digits.len() > 3 || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let fraction = digits
        .bytes()
        .zip([100, 10, 1])
        .map(|(d, place)| u16::from(d - b'0') * place)
        .sum::<u16>();
    match whole {
        "0" => Some(fraction),
        "1" if fraction == 0 => Some(1000),
        _ => None,
    }
}

fn parse_range(value: &str) -> Option<MediaRange<'_>> {
    let mut fields = value.split(';').map(|s| s.trim_matches([' ', '\t']));
    let media = fields.next()?;
    let mut weight = None;
    let mut charset = false;
    for field in fields {
        if let Some(q) = field.strip_prefix("q=") {
            if weight.is_some() {
                return None;
            }
            weight = Some(quality(q)?);
        } else if !charset && matches!(field, "charset=utf-8" | "charset=\"utf-8\"") {
            charset = true;
        } else {
            return None;
        }
    }
    Some(MediaRange {
        media,
        weight: weight.unwrap_or(1000),
        charset,
    })
}

fn ranges(header: &str) -> Vec<MediaRange<'_>> {
    let mut start = 0;
    let mut quoted = false;
    let mut bytes = header.bytes().enumerate();
    let mut result = Vec::new();
    while let Some((i, b)) = bytes.next() {
        match b {
            b'\\' if quoted => {
                bytes.next();
            }
            b'"' => quoted = !quoted,
            b',' if !quoted => {
                result.extend(parse_range(&header[start..i]));
                start = i + 1;
            }
            _ => {}
        }
    }
    if !quoted {
        result.extend(parse_range(&header[start..]));
    }
    result
}

/// Specificity takes precedence within each representation, then quality across representations.
fn preference(media: &str, ranges: &[MediaRange<'_>]) -> (u16, u8) {
    let (kind, _) = media.split_once('/').expect("fixed media type");
    let (specificity, quality) = ranges
        .iter()
        .filter_map(|range| {
            let rank = if range.media == media {
                2
            } else if range.media.strip_suffix("/*") == Some(kind) {
                1
            } else if range.media == "*/*" {
                0
            } else {
                return None;
            };
            Some((rank * 2 + u8::from(range.charset), range.weight))
        })
        .max()
        .unwrap_or_default();
    (quality, specificity)
}

pub fn decide_web_request(request: WebRequest<'_>) -> WebDecision {
    if !matches!(request.method, "GET" | "HEAD") {
        return WebDecision::reject(405);
    }
    let header = request.accept.unwrap_or("*/*").to_ascii_lowercase();
    let ranges = ranges(&header);
    let mut best = (0, 0);
    let mut result = WebDecision::reject(406);
    for representation in [
        Representation::Html,
        Representation::Json,
        Representation::Markdown,
    ] {
        let candidate = preference(representation.media_type(), &ranges);
        if candidate.0 > 0 && candidate > best {
            result = WebDecision {
                status: 200,
                representation: Some(representation),
                send_body: request.method == "GET",
                shared: !request.credentials && !request.private_route,
            };
            best = candidate;
        }
    }
    result
}

/// Project a document using distinct shared and isolated handlers. A rejected request invokes neither.
pub fn serve_document<T, E>(
    request: WebRequest<'_>,
    public: impl FnOnce(Representation) -> Result<T, E>,
    isolated: impl FnOnce(Representation) -> Result<T, E>,
) -> Result<(WebDecision, Option<T>), E> {
    let policy = decide_web_request(request);
    let Some(media) = policy.representation else {
        return Ok((policy, None));
    };
    let body = if policy.shared {
        public(media)?
    } else {
        isolated(media)?
    };
    Ok((policy, policy.send_body.then_some(body)))
}

#[cfg(test)]
mod tests {
    use super::*;
    const VECTORS: &str = include_str!("../../../packages/runtime/test/fixtures/web-v1.tsv");

    #[test]
    fn web_v1() {
        let mut count = 0;
        for row in VECTORS.lines().skip(1) {
            let fields: Vec<_> = row.split('\t').collect();
            let [
                name,
                method,
                accept,
                credentials,
                private_route,
                status,
                media,
                body,
                shared,
            ] = fields[..]
            else {
                panic!("invalid web-v1 row {row}")
            };
            let request = WebRequest {
                method,
                accept: (accept != "-").then_some(accept),
                credentials: credentials == "1",
                private_route: private_route == "1",
            };
            let expected_shared = shared == "1";
            let (decision, content) = serve_document(
                request,
                |representation| {
                    assert!(expected_shared, "{name}");
                    Ok::<_, ()>(representation)
                },
                |representation| {
                    assert!(!expected_shared, "{name}");
                    Ok(representation)
                },
            )
            .unwrap();
            assert_eq!(decision.status.to_string(), status, "{name}");
            assert_eq!(
                decision
                    .representation
                    .map(Representation::media_type)
                    .unwrap_or("-"),
                media,
                "{name}"
            );
            assert_eq!(decision.send_body, body == "1", "{name}");
            assert_eq!(content.is_some(), decision.send_body, "{name}");
            assert_eq!(decision.shared, expected_shared, "{name}");
            let headers = decision
                .headers()
                .collect::<std::collections::BTreeMap<_, _>>();
            assert!(headers["vary"].contains("Accept"));
            assert_eq!(
                headers["cache-control"],
                if expected_shared {
                    "no-cache"
                } else {
                    "private, no-store"
                }
            );
            assert_eq!(
                headers.get("allow").copied(),
                (status == "405").then_some("GET, HEAD")
            );
            assert_eq!(
                headers.get("content-type").copied(),
                (media != "-").then_some(media)
            );
            count += 1;
        }
        assert!(count >= 29);
    }
}
