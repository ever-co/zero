//! Ordered conversation evaluations. Spec 059 FR-006, §23.
use crate::{AgentProvider, Reply, Runtime, Scope, SessionStore, Status};
use serde::{Deserialize, Deserializer, Serialize};
use std::fmt::Write;
use uuid::Uuid;

const MAX_AMOUNT: u64 = 9_007_199_254_740_991;

fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<T>, D::Error> {
    T::deserialize(d).map(Some)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Case {
    turns: Vec<Check>,
    #[serde(default, deserialize_with = "present")]
    limits: Option<Usage>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Check {
    message: String,
    #[serde(default, deserialize_with = "present")]
    equals: Option<String>,
    #[serde(default, deserialize_with = "present")]
    includes: Option<Vec<String>>,
    #[serde(default, deserialize_with = "present")]
    excludes: Option<Vec<String>>,
    #[serde(default, deserialize_with = "present")]
    signals: Option<Vec<String>>,
    #[serde(default)]
    recover: bool,
}

#[derive(Debug, Default, PartialEq, Eq, Copy, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Usage {
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub input_tokens: Option<u64>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub output_tokens: Option<u64>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub cost_micros: Option<u64>,
}

impl Usage {
    fn valid(self) -> bool {
        self != Self::default()
            && [self.input_tokens, self.output_tokens, self.cost_micros]
                .into_iter()
                .flatten()
                .all(|n| n <= MAX_AMOUNT)
    }
    fn check(self, actual: Self) -> Option<Failure> {
        let mut failure = None;
        for (limit, value) in [
            (self.input_tokens, actual.input_tokens),
            (self.output_tokens, actual.output_tokens),
            (self.cost_micros, actual.cost_micros),
        ] {
            if let Some(limit) = limit {
                let Some(value) = value else {
                    return Some(Failure::Usage);
                };
                if value > limit {
                    failure = Some(Failure::Budget);
                }
            }
        }
        failure
    }
}

fn bounded(value: &str, limit: usize) -> bool {
    value.len() <= limit && value.bytes().any(|b| !matches!(b, b' ' | 9..=13))
}

impl Check {
    fn valid(&self) -> bool {
        bounded(&self.message, 8192)
            && (self.equals.is_some() || self.includes.is_some())
            && self.equals.as_ref().is_none_or(|s| bounded(s, 1024))
            && [&self.includes, &self.excludes, &self.signals]
                .into_iter()
                .flatten()
                .all(|terms| {
                    (1..=16).contains(&terms.len())
                        && terms.iter().enumerate().all(|(index, term)| {
                            bounded(term, 1024) && !terms[..index].contains(term)
                        })
                })
    }

    fn accepts(&self, text: &str) -> bool {
        self.equals.as_ref().is_none_or(|s| s == text)
            && self.includes.iter().flatten().all(|s| text.contains(s))
            && !self.excludes.iter().flatten().any(|s| text.contains(s))
    }
}

#[derive(Debug, PartialEq, Eq)]
pub struct InvalidCases;

#[derive(Debug, Copy, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Failure {
    Open,
    Send,
    Reply,
    Content,
    Recovery,
    Usage,
    Budget,
    Cancelled,
    Close,
}

impl Failure {
    fn label(self) -> &'static str {
        match self {
            Self::Open => "open",
            Self::Send => "send",
            Self::Reply => "reply",
            Self::Content => "content",
            Self::Recovery => "recovery",
            Self::Usage => "usage",
            Self::Budget => "budget",
            Self::Cancelled => "cancelled",
            Self::Close => "close",
        }
    }
}

#[derive(Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    pub turns: usize,
    pub matched: usize,
    pub signals: usize,
    pub failure: Option<Failure>,
    pub cleanup_failed: bool,
    pub usage: Option<Usage>,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Report {
    version: u8,
    pub passed: usize,
    pub failed: usize,
    pub cases: Vec<Outcome>,
}

impl Report {
    /// Closed XML vocabulary. Never include a source case, session or provider diagnostic.
    pub fn junit(&self) -> String {
        let mut out = format!(
            r#"<testsuite name="conversations" tests="{}" failures="{}">"#,
            self.cases.len(),
            self.failed
        );
        for (i, row) in self.cases.iter().enumerate() {
            write!(out, r#"<testcase name="case-{}">"#, i + 1).unwrap();
            if let Some(failure) = row.failure {
                write!(
                    out,
                    r#"<failure type="{}" message="turn {}"/>"#,
                    failure.label(),
                    row.turns
                )
                .unwrap();
            }
            out.push_str("</testcase>");
        }
        out.push_str("</testsuite>");
        out
    }
}

#[derive(Debug, PartialEq, Eq)]
pub struct Unavailable;

/// A new test session owns its credentials. Cumulative usage is optional.
pub trait Session {
    fn send(&mut self, message: &str, key: &str) -> Result<Reply, Unavailable>;
    fn recover(&mut self, _receipt: &str) -> Result<Option<Reply>, Unavailable> {
        Err(Unavailable)
    }
    fn usage(&mut self) -> Result<Usage, Unavailable> {
        Err(Unavailable)
    }
    fn close(self) -> Result<(), Unavailable>;
}

fn run_turns(
    case: &Case,
    session: &mut impl Session,
    row: &mut Outcome,
    cancelled: &impl Fn() -> bool,
) -> Result<(), Failure> {
    for check in &case.turns {
        if cancelled() {
            return Err(Failure::Cancelled);
        }
        row.turns += 1;
        let reply = session
            .send(&check.message, &Uuid::new_v4().to_string())
            .map_err(|_| Failure::Send)?;
        if cancelled() {
            return Err(Failure::Cancelled);
        }
        if reply.status != Status::Completed {
            return Err(Failure::Reply);
        }
        let text = reply.text.as_deref().ok_or(Failure::Reply)?;
        for term in check.signals.iter().flatten() {
            row.signals += 1;
            row.matched += usize::from(text.contains(term));
        }
        if !check.accepts(text) {
            return Err(Failure::Content);
        }
        if check.recover
            && (reply.receipt.is_empty()
                || session
                    .recover(&reply.receipt)
                    .map_err(|_| Failure::Recovery)?
                    .as_ref()
                    != Some(&reply))
        {
            return Err(Failure::Recovery);
        }
    }
    if cancelled() {
        return Err(Failure::Cancelled);
    }
    if let Some(limits) = case.limits {
        let actual = session.usage().map_err(|_| Failure::Usage)?;
        if !actual.valid() {
            return Err(Failure::Usage);
        }
        row.usage = Some(actual);
        if let Some(failure) = limits.check(actual) {
            return Err(failure);
        }
    }
    Ok(())
}

/// Validate all cases first. Cancellation is cooperative between synchronous operations.
pub fn evaluate<S: Session>(
    cases: &[Case],
    mut open: impl FnMut() -> Result<S, Unavailable>,
    cancelled: impl Fn() -> bool,
) -> Result<Report, InvalidCases> {
    if !(1..=64).contains(&cases.len())
        || cases.iter().any(|case| {
            !(1..=16).contains(&case.turns.len())
                || !case.turns.iter().all(Check::valid)
                || case.limits.is_some_and(|usage| !usage.valid())
        })
    {
        return Err(InvalidCases);
    }
    let mut results = Vec::with_capacity(cases.len());
    for case in cases {
        let mut row = Outcome::default();
        if cancelled() {
            row.failure = Some(Failure::Cancelled);
        } else if let Ok(mut session) = open() {
            row.failure = run_turns(case, &mut session, &mut row, &cancelled).err();
            if session.close().is_err() {
                row.cleanup_failed = true;
                row.failure.get_or_insert(Failure::Close);
            }
            if cancelled() {
                row.failure.get_or_insert(Failure::Cancelled);
            }
        } else {
            row.failure = Some(Failure::Open);
        }
        results.push(row);
    }
    let failed = results.iter().filter(|row| row.failure.is_some()).count();
    Ok(Report {
        version: 1,
        passed: cases.len() - failed,
        failed,
        cases: results,
    })
}

struct Native<'a, P, S> {
    runtime: &'a Runtime<P, S>,
    scope: &'a Scope,
    session: String,
}

impl<P: AgentProvider, S: SessionStore> Session for Native<'_, P, S> {
    fn send(&mut self, message: &str, key: &str) -> Result<Reply, Unavailable> {
        self.runtime
            .send(self.scope, &self.session, message, key)
            .map_err(|_| Unavailable)
    }
    fn recover(&mut self, receipt: &str) -> Result<Option<Reply>, Unavailable> {
        self.runtime
            .recover(self.scope, &self.session, receipt)
            .map_err(|_| Unavailable)
    }
    fn close(self) -> Result<(), Unavailable> {
        self.runtime
            .close(self.scope, &self.session)
            .map_err(|_| Unavailable)
    }
}

/// Native session adapter. A provider with metering can implement Session and supply usage().
pub fn evaluate_native<P: AgentProvider, S: SessionStore>(
    cases: &[Case],
    runtime: &Runtime<P, S>,
    scope: &Scope,
) -> Result<Report, InvalidCases> {
    evaluate(
        cases,
        || {
            let session = Uuid::new_v4().to_string();
            runtime.open(scope, &session).map_err(|_| Unavailable)?;
            Ok(Native {
                runtime,
                scope,
                session,
            })
        },
        || false,
    )
}
