//! A fresh, permission-checked catalog for a single admitted turn.
//! Callbacks are trusted host code. JSON requests and observations are untrusted.
use crate::{AgentProvider, ContextInput, Error, Exchange, GenerationFailed, Scope, Turn};
use serde_json::{Value, json};
use std::collections::BTreeSet;

type Outcome<T> = Result<T, GenerationFailed>;
type Handler = dyn Fn(&Value) -> Outcome<Value> + Send + Sync;

pub struct Entry {
    pub name: String,
    pub description: String,
    pub usage: String,
    pub validate: Box<Handler>,
    pub execute: Box<Handler>,
}

#[derive(Clone, Copy)]
pub struct Caller<'a> {
    pub scope: &'a Scope,
    pub session: &'a str,
    pub receipt: &'a str,
}

pub enum Grant<'a> {
    Discover(&'a str),
    Invoke(&'a str, &'a Value),
}

#[derive(Default)]
pub struct Plan {
    /// None selects every registered namespace. An empty list selects none.
    pub namespaces: Option<Vec<String>>,
    /// Limit previous tool observations. Removing one invalidates all discoveries.
    pub keep: Option<usize>,
}

/// Authorization must use current grants. A discovery never authorizes invocation.
pub trait Policy: Send + Sync {
    fn select(&self, caller: Caller<'_>) -> Outcome<Vec<Entry>>;
    fn authorize(&self, caller: Caller<'_>, grant: Grant<'_>) -> bool;
    fn plan(&self, _caller: Caller<'_>, _step: usize, _retained: usize) -> Outcome<Plan> {
        Ok(Plan::default())
    }
}

pub struct Binding {
    policy: Box<dyn Policy>,
    steps: usize,
    operations: usize,
}

impl Binding {
    pub fn new(policy: impl Policy + 'static) -> Self {
        Self {
            policy: Box::new(policy),
            steps: 8,
            operations: 12,
        }
    }

    pub fn limits(mut self, steps: usize, operations: usize) -> Result<Self, Error> {
        if !(1..=64).contains(&steps) || !(1..=64).contains(&operations) {
            return Err(Error::Invalid);
        }
        self.steps = steps;
        self.operations = operations;
        Ok(self)
    }
}

/// Search takes {"query": ..., "limit"?: ...}. Call takes {"name": ..., "input": {...}}.
pub enum Decision {
    Answer(String),
    Search(Value),
    Call(Value),
}

pub struct Observation {
    pub operation: &'static str,
    pub arguments: Value,
    pub result: Value,
}

pub struct Step<'a> {
    pub index: usize,
    /// Untrusted content without operation receipts or caller identity.
    pub input: ContextInput<'a>,
    pub observations: &'a [Observation],
    pub tools_enabled: bool,
}

/// An adapter for a model that chooses one operation per step. No implicit
/// support for attachments, repeatable generation or output-limit enforcement.
pub struct CatalogAgent<F>(pub F);

impl<F> AgentProvider for CatalogAgent<F>
where
    F: Fn(Step<'_>) -> Outcome<Decision> + Send + Sync,
{
    fn generate(&self, _: Turn<'_>) -> Outcome<String> {
        Err(GenerationFailed)
    }
    fn accepts_catalog(&self) -> bool {
        true
    }
    fn accepts_recap(&self) -> bool {
        true
    }
    fn generate_with_catalog(
        &self,
        turn: Turn<'_>,
        recap: Option<&str>,
        driver: Driver<'_>,
        _preview: &mut dyn FnMut(&str) -> Outcome<()>,
    ) -> Outcome<String> {
        driver.run(turn, recap, &self.0)
    }
}

pub struct Driver<'a> {
    pub(crate) binding: &'a Binding,
    pub(crate) caller: Caller<'a>,
    pub(crate) active: &'a dyn Fn() -> bool,
}

pub(crate) fn segment(s: &str) -> bool {
    s.len() <= 31
        && s.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'_' | b'-'))
}

fn text(s: &str, max: usize) -> bool {
    !s.trim().is_empty() && s.encode_utf16().count() <= max
}

pub(crate) fn qualified(name: &str) -> bool {
    name.split_once('.')
        .is_some_and(|(ns, local)| segment(ns) && segment(local))
}

fn valid(entries: &[Entry]) -> bool {
    let mut names = BTreeSet::new();
    entries.len() <= 128
        && entries.iter().all(|e| {
            qualified(&e.name)
                && names.insert(&e.name)
                && text(&e.usage, 384)
                && (e.description.is_empty() || text(&e.description, 384))
        })
}

fn namespace(entry: &Entry) -> &str {
    entry.name.split_once('.').expect("checked name").0
}

fn rank(entry: &Entry, term: &str) -> Option<u8> {
    let name = &entry.name;
    let (ns, local) = name.split_once('.')?;
    if let Some((prefix, _)) = term.split_whitespace().next()?.split_once('.')
        && prefix != ns
    {
        return None;
    }
    if name == term {
        return Some(0);
    }
    if local == term {
        return Some(1);
    }
    if ns == term {
        return Some(2);
    }
    if name.starts_with(term) || local.starts_with(term) {
        return Some(3);
    }
    let source = format!("{name} {}", entry.description.to_lowercase());
    term.split_whitespace()
        .all(|word| source.contains(word))
        .then_some(4)
}

fn unavailable() -> Value {
    json!({"ok":false,"error":"Tool unavailable"})
}

fn fits(value: &Value, size: usize) -> bool {
    // Stop writing at the ceiling without allocating a second copy of the input.
    struct Budget(usize);
    impl std::io::Write for Budget {
        fn write(&mut self, data: &[u8]) -> std::io::Result<usize> {
            self.0 = self
                .0
                .checked_sub(data.len())
                .ok_or(std::io::ErrorKind::WriteZero)?;
            Ok(data.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }
    serde_json::to_writer(Budget(size), value).is_ok()
}

struct Catalog<'a> {
    entries: &'a [Entry],
    allowed: BTreeSet<String>,
    visible: BTreeSet<String>,
}

impl Catalog<'_> {
    fn apply(&mut self, plan: Plan, previous: &mut Vec<Observation>) -> Outcome<()> {
        let known: BTreeSet<_> = self
            .entries
            .iter()
            .map(|e| namespace(e).to_owned())
            .collect();
        self.allowed = match plan.namespaces {
            Some(names) => {
                let count = names.len();
                let selected: BTreeSet<_> = names.into_iter().collect();
                if selected.len() != count || !selected.is_subset(&known) {
                    return Err(GenerationFailed);
                }
                selected
            }
            None => known,
        };
        if let Some(keep) = plan.keep {
            if keep > 64 {
                return Err(GenerationFailed);
            }
            if keep < previous.len() {
                self.visible.clear();
                previous.drain(..previous.len() - keep);
            }
        }
        self.visible.retain(|name| {
            name.split_once('.')
                .is_some_and(|(ns, _)| self.allowed.contains(ns))
        });
        Ok(())
    }

    fn search(&mut self, host: &Driver<'_>, args: &Value) -> Outcome<Value> {
        let Some(query) = args
            .get("query")
            .and_then(Value::as_str)
            .filter(|q| text(q, 96))
        else {
            return Ok(unavailable());
        };
        let limit = match args.get("limit") {
            Some(value) => match value.as_f64() {
                Some(n) if (1.0..=50.0).contains(&n) && n.fract() == 0.0 => n as usize,
                _ => return Ok(unavailable()),
            },
            None => 8,
        };
        if args
            .as_object()
            .is_none_or(|obj| obj.keys().any(|k| k != "query" && k != "limit"))
        {
            return Ok(unavailable());
        }
        let term = query.trim().to_lowercase();
        if matches!(
            term.split_whitespace().next(),
            Some("catalog_search" | "catalog_call")
        ) {
            return Ok(json!({"ok":false, "code":"catalog_command",
                "error":"Call catalog_search or catalog_call directly. Search with plain keywords or a qualified tool name."}));
        }
        let mut candidates: Vec<_> = self
            .entries
            .iter()
            .filter(|e| self.allowed.contains(namespace(e)))
            .filter_map(|e| rank(e, &term).map(|r| (r, e)))
            .collect();
        candidates.sort_by_key(|(r, _)| *r);
        let mut hits = Vec::new();
        let mut bytes = 2;
        for (_, entry) in candidates {
            if !host.granted(Grant::Discover(&entry.name))? {
                continue;
            }
            let hit =
                json!({"name":entry.name,"usage":entry.usage,"description":entry.description});
            bytes += usize::from(!hits.is_empty())
                + serde_json::to_vec(&hit)
                    .map_err(|_| GenerationFailed)?
                    .len();
            if bytes > 16_384 {
                break;
            }
            self.visible.insert(entry.name.clone());
            hits.push(hit);
            if hits.len() == limit {
                break;
            }
        }
        Ok(json!({"ok":true,"data":hits}))
    }

    fn call(&self, host: &Driver<'_>, args: &Value) -> Outcome<Value> {
        let Some(name) = args.get("name").and_then(Value::as_str) else {
            return Ok(unavailable());
        };
        let Some(input) = args.get("input").filter(|v| v.is_object()) else {
            return Ok(unavailable());
        };
        if args.as_object().is_none_or(|o| o.len() != 2) || !self.visible.contains(name) {
            return Ok(unavailable());
        }
        let Some(entry) = self.entries.iter().find(|e| e.name == name) else {
            return Ok(unavailable());
        };
        host.check()?;
        let Ok(payload) = (entry.validate)(input) else {
            return Ok(unavailable());
        };
        if !fits(&payload, 8192) || !host.granted(Grant::Invoke(name, &payload))? {
            return Ok(unavailable());
        }
        let result = (entry.execute)(&payload);
        host.check()?;
        Ok(match result {
            Ok(data) if fits(&data, 16_384) => json!({"ok":true,"data":data}),
            _ => unavailable(),
        })
    }
}

impl Driver<'_> {
    fn check(&self) -> Outcome<()> {
        if (self.active)() {
            Ok(())
        } else {
            Err(GenerationFailed)
        }
    }
    fn granted(&self, grant: Grant<'_>) -> Outcome<bool> {
        self.check()?;
        let ok = self.binding.policy.authorize(self.caller, grant);
        self.check()?;
        Ok(ok)
    }

    /// The driver is consumed exactly once, including on failure. The application
    /// model translates decisions and observations to its provider's tool format.
    pub fn run(
        self,
        turn: Turn<'_>,
        recap: Option<&str>,
        mut next: impl FnMut(Step<'_>) -> Outcome<Decision>,
    ) -> Outcome<String> {
        self.check()?;
        let entries = self.binding.policy.select(self.caller)?;
        self.check()?;
        if !valid(&entries) {
            return Err(GenerationFailed);
        }
        let mut catalog = Catalog {
            entries: &entries,
            allowed: BTreeSet::new(),
            visible: BTreeSet::new(),
        };
        let history: Vec<_> = turn
            .history
            .iter()
            .map(|t| Exchange {
                user: &t.message,
                assistant: t.reply.text.as_deref().unwrap_or_default(),
            })
            .collect();
        let mut previous = Vec::new();
        let mut remaining = self.binding.operations;
        for index in 0..self.binding.steps {
            self.check()?;
            let plan = self
                .binding
                .policy
                .plan(self.caller, index, previous.len())?;
            catalog.apply(plan, &mut previous)?;
            self.check()?;
            let decision = next(Step {
                index,
                input: ContextInput {
                    message: turn.message,
                    files: turn.files,
                    continuation: turn.continuation,
                    history: &history,
                    recap,
                },
                observations: &previous,
                tools_enabled: !catalog.allowed.is_empty()
                    && remaining > 0
                    && index + 1 < self.binding.steps,
            })?;
            self.check()?;
            let (operation, mut arguments) = match decision {
                Decision::Answer(answer) => return Ok(answer),
                Decision::Search(args) => ("catalog_search", args),
                Decision::Call(args) => ("catalog_call", args),
            };
            // No effect if there is no remaining model step to consume its result.
            if index + 1 == self.binding.steps {
                return Err(GenerationFailed);
            }
            let result = if !fits(&arguments, 8192) {
                arguments = Value::Null;
                unavailable()
            } else if remaining == 0 || entries.is_empty() {
                unavailable()
            } else if operation == "catalog_search" {
                catalog.search(&self, &arguments)?
            } else {
                catalog.call(&self, &arguments)?
            };
            self.check()?;
            remaining = remaining.saturating_sub(1);
            previous.push(Observation {
                operation,
                arguments,
                result,
            });
        }
        Err(GenerationFailed)
    }
}
