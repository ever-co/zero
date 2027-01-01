//! 063 FR-030. Fixed catalog checks and completion policy, independent of the worker.
use serde_json::Value;
use std::collections::BTreeSet;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ProgramMode {
    Foreground,
    Background,
    Catalog,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ProgramError {
    InvalidReview,
    Incomplete,
}

impl std::fmt::Display for ProgramError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::InvalidReview => "Invalid program review",
            Self::Incomplete => "Incomplete program result",
        })
    }
}

impl std::error::Error for ProgramError {}

pub struct ProgramPolicy {
    mode: ProgramMode,
    child_limit: u8,
    approved: BTreeSet<String>,
    direct_only: BTreeSet<String>,
}

fn names(input: Option<&Value>) -> Option<BTreeSet<String>> {
    let list = input?.as_array()?;
    if list.len() > 512 {
        return None;
    }
    let mut seen = BTreeSet::new();
    for item in list {
        let name = item.as_str()?;
        if name.len() > 128
            || !name.as_bytes().first()?.is_ascii_alphabetic()
            || !name
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
            || matches!(
                name,
                "constructor"
                    | "hasOwnProperty"
                    | "isPrototypeOf"
                    | "propertyIsEnumerable"
                    | "toLocaleString"
                    | "toString"
                    | "valueOf"
            )
            || !seen.insert(name.to_owned())
        {
            return None;
        }
    }
    Some(seen)
}

impl ProgramPolicy {
    /// Supply the complete independent inventory for catalog mode only.
    pub fn compile(review: &Value, inventory: Option<&Value>) -> Result<Self, ProgramError> {
        Self::parse(review, inventory).ok_or(ProgramError::InvalidReview)
    }

    fn parse(review: &Value, inventory: Option<&Value>) -> Option<Self> {
        let fields = review.as_object()?;
        let limit = fields.get("childLimit")?.as_f64()?;
        if !(1.0..=128.0).contains(&limit) || limit.fract() != 0.0 {
            return None;
        }
        let mode = match fields.get("mode")?.as_str()? {
            "catalog" => ProgramMode::Catalog,
            "foreground" => ProgramMode::Foreground,
            "background" => ProgramMode::Background,
            _ => return None,
        };
        let (approved, direct_only) = if mode == ProgramMode::Catalog {
            let mut remaining = names(inventory)?;
            let approved = names(fields.get("program"))?;
            let direct = names(fields.get("directOnly"))?;
            if fields.len() != 4
                || approved.is_empty()
                || !approved
                    .iter()
                    .chain(&direct)
                    .all(|name| remaining.remove(name))
                || !remaining.is_empty()
            {
                return None;
            }
            (approved, direct)
        } else {
            if fields.len() != 2 || inventory.is_some() {
                return None;
            }
            (BTreeSet::new(), BTreeSet::new())
        };
        Some(Self {
            mode,
            child_limit: limit as u8,
            approved,
            direct_only,
        })
    }

    pub fn mode(&self) -> ProgramMode {
        self.mode
    }

    pub fn child_limit(&self) -> u8 {
        self.child_limit
    }

    pub fn direct_only(&self) -> impl Iterator<Item = &str> {
        self.direct_only.iter().map(String::as_str)
    }

    /// The static filter never replaces a live authorization decision.
    pub fn allows(&self, name: &str) -> bool {
        self.approved.contains(name)
    }

    /// Allocate once per program. Retain the same limit across local steps.
    pub fn start(&self) -> ChildBudget {
        ChildBudget {
            remaining: self.child_limit,
        }
    }
}

pub struct ChildBudget {
    remaining: u8,
}

impl ChildBudget {
    /// Spend a slot before dispatch, including when dispatch subsequently fails.
    #[must_use]
    pub const fn take_child(&mut self) -> bool {
        if self.remaining == 0 {
            return false;
        }
        self.remaining -= 1;
        true
    }
}

/// Read an already correlated receipt. The result still needs an application schema.
pub fn completed_value(receipt: &Value, expected_calls: usize) -> Result<&Value, ProgramError> {
    let invalid = ProgramError::Incomplete;
    let body = receipt.as_object().ok_or(invalid)?;
    let calls = body
        .get("calls")
        .and_then(Value::as_object)
        .ok_or(invalid)?;
    if expected_calls > 1024
        || body.contains_key("error")
        || body
            .get("notCompleted")
            .is_some_and(|v| v.as_array().is_none_or(|a| !a.is_empty()))
        || calls.get("completed").and_then(Value::as_f64) != Some(expected_calls as f64)
    {
        return Err(invalid);
    }
    for (outcome, count) in calls {
        match outcome.as_str() {
            "completed" => {}
            "failed" | "rejected" | "interrupted" | "abandoned" if count.as_f64() == Some(0.0) => {}
            _ => return Err(invalid),
        }
    }
    body.get("result").ok_or(invalid)
}
