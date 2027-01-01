//! Native lifecycle for a trusted, network-isolated driver. See spec 072 FR-006.
use super::{Claim, Commit, Failure, Job, Journal, Owner, Request, field};
use std::time::{Duration, Instant};

/// The host has already authorized the owner. Never pass the journal claim to the SDK.
#[derive(Clone, Copy)]
pub struct Target<'a> {
    pub slot: &'a str,
    pub generation: &'a str,
    pub template: Option<&'a str>,
    /// Apply this absolute deadline to all transport calls for this operation.
    pub deadline: Instant,
}

/// The implementation must check ownership, networking and retention before accessing a
/// workspace. Dropping Connection releases only that client. Bound all remote work, including
/// a machine left behind when the worker dies, independently of the journal.
pub trait Driver {
    type Connection;
    fn backend(&self) -> &str;
    fn denies_network(&self) -> bool;
    fn create(&mut self, target: Target<'_>) -> Result<String, Failure>;
    /// Look up the exact reserved generation. Never create or wake during lookup.
    fn locate(&mut self, target: Target<'_>) -> Result<Option<String>, Failure>;
    fn attach(&mut self, target: Target<'_>, machine: &str) -> Result<Self::Connection, Failure>;
    fn pause(&mut self, target: Target<'_>, machine: &str) -> Result<(), Failure>;
    fn end(&mut self, target: Target<'_>, machine: &str) -> Result<(), Failure>;
}

pub struct Session<C> {
    pub generation: String,
    pub connection: C,
}

enum Outcome<C> {
    Ready(String, C),
    Paused,
    Ended,
}

fn invoke<D: Driver>(
    driver: &mut D,
    work: &Claim,
    deadline: Instant,
) -> Result<Outcome<D::Connection>, Failure> {
    let target = Target {
        slot: &work.slot,
        generation: &work.generation,
        template: work.template.as_deref(),
        deadline,
    };
    let machine = match (&work.machine, work.job) {
        (Some(machine), _) => machine.clone(),
        (None, Job::Create) => driver.create(target)?,
        (None, Job::Recover | Job::End) => driver.locate(target)?.ok_or(Failure::Uncertain)?,
        _ => return Err(Failure::Unavailable),
    };
    if !field(&machine) {
        return Err(Failure::Uncertain);
    }
    if Instant::now() >= deadline {
        return Err(Failure::Cancelled);
    }
    match work.job {
        Job::Pause => driver.pause(target, &machine).map(|()| Outcome::Paused),
        Job::End => driver.end(target, &machine).map(|()| Outcome::Ended),
        _ => {
            let client = driver.attach(target, &machine)?;
            Ok(Outcome::Ready(machine, client))
        }
    }
}

/// Run on the host's blocking worker. A successful start or resume returns one client.
/// A cancellation leaves the lease in place. Only a confirmed loss of a known machine is gone.
pub fn manage<J: Journal, D: Driver>(
    journal: &mut J,
    driver: &mut D,
    owner: &Owner<'_>,
    request: Request<'_>,
    deadline_ms: u32,
) -> Result<Option<Session<D::Connection>>, Failure> {
    if !driver.denies_network() || !(500..=115000).contains(&deadline_ms) {
        return Err(Failure::Policy);
    }
    let Some(work) = journal.begin(owner, driver.backend(), request, deadline_ms + 5000)? else {
        return Ok(None);
    };
    let deadline = Instant::now() + Duration::from_millis(u64::from(deadline_ms));
    let outcome = invoke(driver, &work, deadline);
    if Instant::now() >= deadline || matches!(outcome, Err(Failure::Cancelled)) {
        return Err(Failure::Cancelled);
    }
    let commit = match &outcome {
        Ok(Outcome::Ready(id, _)) => Commit::Ready(id),
        Ok(Outcome::Paused) => Commit::Paused,
        Ok(Outcome::Ended) => Commit::Ended,
        Err(Failure::Gone) if work.machine.is_some() => {
            if work.job == Job::End {
                Commit::Ended
            } else {
                Commit::Gone
            }
        }
        Err(_) => Commit::Failed,
    };
    journal.finish(&work, commit)?;
    match outcome {
        Ok(Outcome::Ready(_, connection)) => Ok(Some(Session {
            generation: work.generation,
            connection,
        })),
        Ok(_) => Ok(None),
        Err(Failure::Gone) if work.machine.is_none() => Err(Failure::Uncertain),
        Err(Failure::Gone) if matches!(work.job, Job::Pause | Job::End) => Ok(None),
        Err(error) => Err(error),
    }
}
