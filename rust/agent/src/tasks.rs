//! 060 FR-010. Private worker grants and an interchangeable journal.
//! The host authenticates the root, chooses a roster and authorizes every external call.
use std::fmt;
mod routing;
pub use routing::{Assignment, AssignmentRoute, AssignmentTarget, route_assignment};
#[cfg(feature = "sqlite")]
mod sqlite;
#[cfg(feature = "sqlite")]
pub use sqlite::SqliteTasks;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TaskError {
    Grant,
    Budget,
    Duplicate,
    Expired,
    Cancelled,
    Storage,
    Execution,
}
impl fmt::Display for TaskError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "task rejected ({self:?})")
    }
}
impl std::error::Error for TaskError {}
pub type Result<T> = std::result::Result<T, TaskError>;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Budget {
    pub steps: u64,
    pub cost: u64,
}

/// All workers for a root must receive the same limits and policy revision.
pub struct Limits<'a> {
    pub run_id: &'a str,
    pub revision: &'a str,
    pub budget: Budget,
    pub deadline_ms: u64,
    pub max_depth: u64,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Status {
    Running,
    Completed,
    Cancelled,
    Failed,
    Expired,
    Indeterminate,
}

#[derive(Clone, Debug)]
pub struct Task {
    pub id: String,
    pub parent: Option<String>,
    pub agent: String,
    pub tools: Vec<String>,
    pub depth: u64,
    pub budget: Budget,
    pub progress: u8,
    pub status: Status,
}

pub struct Notice {
    pub key: String,
    pub child_id: String,
    pub status: Status,
}

/// Bind to one authenticated root. Do not expose this handle to a caller or model.
/// Reserve the full amount atomically. Terminal writes revoke descendants and enqueue a notice.
pub trait TaskJournal {
    fn remaining(&self) -> Result<Budget>;
    fn inspect(&self, id: &str) -> Result<Option<Task>>;
    fn assignment(&self, key: &str) -> Result<Option<Task>>;
    fn reserve(&mut self, task: &Task, key: Option<&str>) -> Result<()>;
    fn report(&mut self, id: &str, percent: u8) -> Result<()>;
    fn finish(&mut self, id: &str, status: Status) -> Result<()>;
    fn cancel(&mut self) -> Result<()>;
    /// The sink must recheck its audience and deduplicate by notice key.
    fn publish_one(&mut self, post: &mut dyn FnMut(&Notice) -> Result<()>) -> Result<bool>;
}

/// A trusted executor may inspect and report on its own grant only.
pub struct Work<'a> {
    pub task: &'a Task,
    journal: &'a mut dyn TaskJournal,
}

impl Work<'_> {
    /// Check before each effect and after every blocking operation.
    pub fn check(&self) -> Result<()> {
        match self.journal.inspect(&self.task.id)?.map(|t| t.status) {
            Some(Status::Running) => Ok(()),
            Some(Status::Expired) => Err(TaskError::Expired),
            _ => Err(TaskError::Cancelled),
        }
    }

    pub fn report(&mut self, percent: u8) -> Result<()> {
        self.journal.report(&self.task.id, percent)
    }
}

/// A reviewed roster entry. All prices and delegated names come from this host policy.
pub struct Agent<'a> {
    pub name: &'a str,
    pub tools: &'a [&'a str],
    pub delegates: &'a [&'a str],
    pub max_steps: u64,
    pub cost_per_step: u64,
}

pub struct Request<'a> {
    pub agent: &'a str,
    pub tools: &'a [&'a str],
    pub steps: u64,
}

const SAFE: u64 = 9_007_199_254_740_991;
fn valid(value: &str) -> bool {
    !value.trim().is_empty()
        && value.len() <= 512
        && !value.chars().any(|c| c < ' ' || c == '\u{7f}')
}

/// The host chooses the assignment key and parent. Capture the prompt in the executor
/// and give the model only the narrowed tools. Treat every returned value as untrusted.
pub fn dispatch<T>(
    journal: &mut dyn TaskJournal,
    roster: &[Agent<'_>],
    key: Option<&str>,
    parent: Option<&str>,
    request: Request<'_>,
    execute: impl FnOnce(&mut Work<'_>) -> Result<T>,
) -> Result<T> {
    let lookup = |name: &str| {
        let mut entries = roster.iter().filter(|a| a.name == name);
        let entry = entries.next().ok_or(TaskError::Grant)?;
        if entries.next().is_some() {
            return Err(TaskError::Grant);
        }
        Ok(entry)
    };
    let agent = lookup(request.agent)?;
    if !valid(request.agent)
        || key.is_some_and(|s| !valid(s))
        || request.tools.len() > 256
        || request.tools.iter().enumerate().any(|(i, name)| {
            !valid(name) || !agent.tools.contains(name) || request.tools[..i].contains(name)
        })
    {
        return Err(TaskError::Grant);
    }
    let depth = match parent {
        None => 1,
        Some(id) => {
            let ancestor = journal.inspect(id)?.ok_or(TaskError::Cancelled)?;
            if ancestor.status != Status::Running {
                return Err(TaskError::Cancelled);
            }
            if !lookup(&ancestor.agent)?.delegates.contains(&request.agent)
                || request
                    .tools
                    .iter()
                    .any(|name| !ancestor.tools.iter().any(|t| t == name))
            {
                return Err(TaskError::Grant);
            }
            ancestor.depth.checked_add(1).ok_or(TaskError::Grant)?
        }
    };
    let steps = request.steps;
    let cost = steps
        .checked_mul(agent.cost_per_step)
        .ok_or(TaskError::Budget)?;
    if steps == 0 || steps > agent.max_steps || cost == 0 || cost > SAFE {
        return Err(TaskError::Budget);
    }
    let task = Task {
        id: uuid::Uuid::new_v4().to_string(),
        parent: parent.map(str::to_owned),
        agent: request.agent.to_owned(),
        tools: request.tools.iter().map(|t| t.to_string()).collect(),
        depth,
        budget: Budget { steps, cost },
        progress: 0,
        status: Status::Running,
    };
    journal.reserve(&task, key)?;
    let mut work = Work {
        task: &task,
        journal,
    };
    work.check()?;
    let result = execute(&mut work);
    journal.finish(
        &task.id,
        if result.is_ok() {
            Status::Completed
        } else {
            Status::Failed
        },
    )?;
    result
}
