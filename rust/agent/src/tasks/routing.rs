//! Candidate selection for root assignments, spec 060 FR-011–012.
use super::{Agent, Request, Result, Task, TaskError, TaskJournal, Work, dispatch, valid};

#[derive(Debug, Clone, Copy)]
pub struct AssignmentTarget<'a> {
    pub agent: &'a str,
    pub description: &'a str,
}

/// The host binds key to an immutable item. Reauthorize targets before every call.
pub struct Assignment<'a> {
    pub key: &'a str,
    pub targets: &'a [AssignmentTarget<'a>],
    pub prompt: &'a str,
    pub tools: &'a [&'a str],
    pub steps: u64,
}

#[derive(Debug)]
pub enum AssignmentRoute<T> {
    Existing(Task),
    Executed(T),
}

/// A selector can only narrow an authenticated menu. Only the reservation winner receives the prompt to execute.
pub fn route_assignment<T>(
    journal: &mut dyn TaskJournal,
    roster: &[Agent<'_>],
    assignment: Assignment<'_>,
    select: impl FnOnce(&[AssignmentTarget<'_>], &str) -> Result<String>,
    execute: impl FnOnce(&mut Work<'_>, &str) -> Result<T>,
) -> Result<AssignmentRoute<T>> {
    let Assignment {
        key,
        targets,
        prompt,
        tools,
        steps,
    } = assignment;
    if !valid(key)
        || prompt.trim().is_empty()
        || prompt.len() > 8192
        || !(1..=64).contains(&targets.len())
        || targets.iter().enumerate().any(|(i, target)| {
            !valid(target.agent)
                || target.agent.trim() != target.agent
                || target.description.trim().is_empty()
                || target.description.len() > 1024
                || target.description.chars().any(|c| c < ' ' || c == '\u{7f}')
                || targets[..i]
                    .iter()
                    .any(|earlier| earlier.agent == target.agent)
                || roster
                    .iter()
                    .filter(|agent| agent.name == target.agent)
                    .count()
                    != 1
        })
    {
        return Err(TaskError::Grant);
    }
    let approved = |name: &str| targets.iter().any(|target| target.agent == name);
    let inspect = |task: Task| {
        if approved(&task.agent) {
            Ok(AssignmentRoute::Existing(task))
        } else {
            Err(TaskError::Grant)
        }
    };
    if let Some(task) = journal.assignment(key)? {
        return inspect(task);
    }
    let agent = if targets.len() == 1 {
        targets[0].agent.to_owned()
    } else {
        select(targets, prompt)?
    };
    if !approved(&agent) {
        return Err(TaskError::Grant);
    }
    let mut admitted = false;
    let result = dispatch(
        journal,
        roster,
        Some(key),
        None,
        Request {
            agent: &agent,
            tools,
            steps,
        },
        |work| {
            admitted = true;
            execute(work, prompt)
        },
    );
    match result {
        Err(TaskError::Duplicate) if !admitted => {
            inspect(journal.assignment(key)?.ok_or(TaskError::Duplicate)?)
        }
        other => other.map(AssignmentRoute::Executed),
    }
}
