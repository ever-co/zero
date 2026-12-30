//! 060 FR-010. Two independent workers and an optional TypeScript process.
#![cfg(feature = "sqlite")]

use ever_zero_agent::{Scope, tasks::*};
use std::path::Path;
use std::process::Command;
use std::sync::Barrier;
use std::time::{SystemTime, UNIX_EPOCH};

fn actor() -> Scope {
    Scope::new("desk", "小組", "reader").unwrap()
}
fn limits(steps: u64) -> Limits<'static> {
    Limits {
        run_id: "run",
        revision: "test-v1",
        budget: Budget {
            steps,
            cost: steps * 3,
        },
        deadline_ms: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_millis() as u64
            + 60_000,
        max_depth: 2,
    }
}
fn roster() -> [Agent<'static>; 2] {
    [
        Agent {
            name: "review",
            tools: &["read"],
            delegates: &["summary"],
            max_steps: 2,
            cost_per_step: 3,
        },
        Agent {
            name: "summary",
            tools: &["read", "write"],
            delegates: &[],
            max_steps: 2,
            cost_per_step: 3,
        },
    ]
}
fn request() -> Request<'static> {
    Request {
        agent: "review",
        tools: &["read"],
        steps: 2,
    }
}

#[test]
fn concurrent_admission_allows_one_worker_and_rejects_reuse_after_restart() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("tasks.db");
    let policy = limits(2);
    let mut left = SqliteTasks::open(&file, &actor(), &policy).unwrap();
    let mut right = SqliteTasks::open(&file, &actor(), &policy).unwrap();
    let barrier = Barrier::new(2);
    let attempt = |worker: &mut SqliteTasks, key: &str| {
        barrier.wait();
        dispatch(worker, &roster(), Some(key), None, request(), |work| {
            work.report(60)?;
            assert_eq!(work.report(59), Err(TaskError::Grant));
            Ok(())
        })
    };
    let results = std::thread::scope(|s| {
        let first = s.spawn(|| attempt(&mut left, "one"));
        let second = s.spawn(|| attempt(&mut right, "two"));
        [first.join().unwrap(), second.join().unwrap()]
    });
    assert!(matches!(
        results,
        [Ok(()), Err(TaskError::Budget)] | [Err(TaskError::Budget), Ok(())]
    ));
    drop((left, right));
    let mut next = SqliteTasks::open(&file, &actor(), &policy).unwrap();
    assert_eq!(next.remaining().unwrap(), Budget { steps: 0, cost: 0 });
    let key = if results[0].is_ok() { "one" } else { "two" };
    let task = next.assignment(key).unwrap().unwrap();
    assert_eq!(task.progress, 100);
    assert_eq!(task.status, Status::Completed);
    assert_eq!(
        dispatch(
            &mut next,
            &roster(),
            Some(key),
            None,
            request(),
            |_| -> Result<()> { panic!() }
        ),
        Err(TaskError::Duplicate)
    );
    let other = Scope::new("desk", "小組", "guest").unwrap();
    let guest = SqliteTasks::open(&file, &other, &policy).unwrap();
    assert!(guest.inspect(&task.id).unwrap().is_none());
    assert!(guest.assignment(key).unwrap().is_none());
    assert!(matches!(
        SqliteTasks::open(
            &file,
            &actor(),
            &Limits {
                revision: "v2",
                ..policy
            }
        ),
        Err(TaskError::Grant)
    ));
}

#[test]
fn narrowed_branch_cannot_widen_grants_or_publish_a_late_result() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("tasks.db");
    let policy = limits(6);
    let open = || SqliteTasks::open(&file, &actor(), &policy).unwrap();
    let (mut owner, mut branch, mut observer) = (open(), open(), open());
    let result = dispatch(
        &mut owner,
        &roster(),
        Some("parent"),
        None,
        request(),
        |parent| {
            let id = Some(parent.task.id.as_str());
            for invalid in [
                request(),
                Request {
                    agent: "summary",
                    tools: &["write"],
                    steps: 1,
                },
            ] {
                assert_eq!(
                    dispatch(&mut branch, &roster(), None, id, invalid, |_| Ok(())),
                    Err(TaskError::Grant)
                );
            }
            let child = dispatch(
                &mut branch,
                &roster(),
                None,
                id,
                Request {
                    agent: "summary",
                    ..request()
                },
                |work| {
                    work.report(40)?;
                    observer.finish(&parent.task.id, Status::Cancelled)?;
                    assert_eq!(work.check(), Err(TaskError::Cancelled));
                    assert_eq!(observer.inspect(&work.task.id)?.unwrap().progress, 40);
                    Ok("late")
                },
            );
            assert_eq!(child, Err(TaskError::Cancelled));
            Ok("late")
        },
    );
    assert_eq!(result, Err(TaskError::Cancelled));
    assert_eq!(owner.remaining().unwrap(), Budget { steps: 2, cost: 6 });
    assert_eq!(
        dispatch(&mut owner, &roster(), None, None, request(), |_| Ok(
            "sibling"
        )),
        Ok("sibling")
    );
    let mut seen = Vec::new();
    while observer
        .publish_one(&mut |n| {
            seen.push(n.status);
            Ok(())
        })
        .unwrap()
    {}
    assert_eq!(
        seen,
        [Status::Cancelled, Status::Cancelled, Status::Completed]
    );
}

#[test]
fn abandoned_work_stays_charged_and_notifications_survive_a_lost_ack() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("tasks.db");
    let policy = limits(4);
    let mut a = SqliteTasks::open(&file, &actor(), &policy).unwrap();
    a.reserve(
        &Task {
            id: "worker".into(),
            parent: None,
            agent: "review".into(),
            tools: vec![],
            depth: 1,
            budget: Budget { steps: 2, cost: 6 },
            progress: 0,
            status: Status::Running,
        },
        Some("stranded"),
    )
    .unwrap();
    drop(a);
    let mut b = SqliteTasks::open(&file, &actor(), &policy).unwrap();
    b.finish("worker", Status::Indeterminate).unwrap();
    let mut key = String::new();
    assert_eq!(
        b.publish_one(&mut |n| {
            key = n.key.clone();
            Err(TaskError::Execution)
        }),
        Err(TaskError::Execution)
    );
    assert!(
        b.publish_one(&mut |n| {
            assert_eq!(key, n.key);
            assert_eq!(n.status, Status::Indeterminate);
            Ok(())
        })
        .unwrap()
    );
    assert!(!b.publish_one(&mut |_| panic!()).unwrap());
    assert_eq!(b.remaining().unwrap(), Budget { steps: 2, cost: 6 });
    b.cancel().unwrap();
    assert_eq!(
        dispatch(&mut b, &roster(), None, None, request(), |_| Ok(())),
        Err(TaskError::Cancelled)
    );
    let mut late = SqliteTasks::open(
        &file,
        &actor(),
        &Limits {
            deadline_ms: 1,
            run_id: "expired",
            ..policy
        },
    )
    .unwrap();
    assert_eq!(
        dispatch(&mut late, &roster(), None, None, request(), |_| Ok(())),
        Err(TaskError::Expired)
    );
}

#[test]
#[ignore = "build @ever-zero/plugin-agent-delegation and its dependencies first"]
fn typescript_and_rust_share_cancellation_budget_and_publication_keys() {
    use std::io::{BufRead, BufReader};
    use std::process::Stdio;
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("tasks.db");
    let policy = limits(4);
    let mut origin = SqliteTasks::open(&file, &actor(), &policy).unwrap();
    let mut observer = SqliteTasks::open(&file, &actor(), &policy).unwrap();
    let mut first_key = String::new();
    let result = dispatch(
        &mut origin,
        &roster(),
        Some("rust"),
        None,
        request(),
        |work| {
            work.report(20)?;
            let path = Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../../packages/plugins/agent-delegation/test/worker.mjs");
            let mut process = Command::new("node")
                .current_dir(Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
                .args(["--import", "tsx"])
                .arg(path)
                .arg(&file)
                .arg(policy.deadline_ms.to_string())
                .stdout(Stdio::piped())
                .spawn()
                .unwrap();
            let mut lines = BufReader::new(process.stdout.take().unwrap()).lines();
            let observed = lines.next();
            let pending = observer.assignment("typescript");
            let cancelled = match &pending {
                Ok(Some(other)) => observer.finish(&other.id, Status::Cancelled),
                _ => Err(TaskError::Storage),
            };
            let exit = process.wait().unwrap();
            cancelled?;
            assert!(exit.success());
            first_key = observed.unwrap().unwrap();
            assert_eq!(first_key.len(), 64);
            assert_eq!(work.check(), Err(TaskError::Cancelled));
            let other = pending.unwrap().unwrap();
            assert_eq!(other.progress, 55);
            let restored = route_assignment::<()>(
                &mut observer,
                &roster(),
                item("typescript", &TARGETS),
                |_, _| panic!("reselected"),
                |_, _| panic!("redelivered"),
            )?;
            assert!(
                matches!(restored, AssignmentRoute::Existing(task) if task.id==other.id && task.status==Status::Cancelled)
            );
            assert_eq!(other.tools, ["read"]);
            assert_eq!(observer.remaining()?, Budget { steps: 0, cost: 0 });
            assert_eq!(
                dispatch(
                    &mut observer,
                    &roster(),
                    Some("typescript"),
                    None,
                    request(),
                    |_| Ok(())
                ),
                Err(TaskError::Duplicate)
            );

            Ok("late")
        },
    );
    assert_eq!(result, Err(TaskError::Cancelled));
    assert!(
        origin
            .publish_one(&mut |n| {
                assert_eq!(first_key, n.key);
                assert_eq!(n.status, Status::Cancelled);
                Ok(())
            })
            .unwrap()
    );
    assert!(
        origin
            .publish_one(&mut |n| {
                assert_ne!(n.key, first_key);
                Ok(())
            })
            .unwrap()
    );
    assert!(!origin.publish_one(&mut |_| panic!()).unwrap());
}

const TARGETS: [AssignmentTarget<'static>; 2] = [
    AssignmentTarget {
        agent: "review",
        description: "Check facts",
    },
    AssignmentTarget {
        agent: "summary",
        description: "Write a summary",
    },
];

fn item<'a>(key: &'a str, targets: &'a [AssignmentTarget<'a>]) -> Assignment<'a> {
    Assignment {
        key,
        targets,
        prompt: "Private question",
        tools: &["read"],
        steps: 2,
    }
}

#[test]
fn route_once_and_keep_the_terminal_placement() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("tasks.db");
    let policy = limits(4);
    let mut origin = SqliteTasks::open(&file, &actor(), &policy).unwrap();
    let mut observer = SqliteTasks::open(&file, &actor(), &policy).unwrap();
    let denied = route_assignment(
        &mut origin,
        &roster(),
        item("pick", &TARGETS),
        |_, _| Ok("unknown".to_owned()),
        |_, _| Ok(()),
    );
    assert!(matches!(denied, Err(TaskError::Grant)));
    let chosen = route_assignment(
        &mut origin,
        &roster(),
        item("pick", &TARGETS),
        |options, q| {
            assert_eq!(q, "Private question");
            Ok(options[0].agent.to_owned())
        },
        |work, q| {
            assert_eq!(work.task.agent, "review");
            assert_eq!(q, "Private question");
            let prior = route_assignment::<()>(
                &mut observer,
                &roster(),
                item("pick", &TARGETS),
                |_, _| panic!("reselected"),
                |_, _| panic!("redelivered"),
            )?;
            assert!(
                matches!(prior,AssignmentRoute::Existing(task) if task.status==Status::Running)
            );
            Ok("private answer")
        },
    )
    .unwrap();
    assert!(matches!(
        chosen,
        AssignmentRoute::Executed("private answer")
    ));
    let replay = route_assignment::<()>(
        &mut observer,
        &roster(),
        item("pick", &TARGETS[1..]),
        |_, _| panic!(),
        |_, _| panic!(),
    );
    assert!(matches!(replay, Err(TaskError::Grant)));
    let failed = route_assignment::<()>(
        &mut origin,
        &roster(),
        item("other", &TARGETS[1..]),
        |_, _| panic!("single candidate"),
        |_, _| Err(TaskError::Execution),
    );
    assert!(matches!(failed, Err(TaskError::Execution)));
    drop(origin);
    let mut reopened = SqliteTasks::open(&file, &actor(), &policy).unwrap();
    for (key, status) in [("pick", Status::Completed), ("other", Status::Failed)] {
        let prior = route_assignment::<()>(
            &mut reopened,
            &roster(),
            item(key, &TARGETS),
            |_, _| panic!(),
            |_, _| panic!(),
        )
        .unwrap();
        assert!(matches!(prior,AssignmentRoute::Existing(task) if task.status==status));
    }
    assert_eq!(reopened.remaining().unwrap(), Budget { steps: 0, cost: 0 });
}
