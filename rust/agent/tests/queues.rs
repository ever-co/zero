//! 061 FR-011–012. Independent providers and cross-process queue handoff.
#![cfg(feature = "queues")]
use ever_zero_agent::queues::*;

const SCOPE: Scope<'_> = Scope {
    application: "desk",
    tenant: "north",
    principal: "reader",
    queue: "refresh",
};

fn route() -> ScheduledRoute<'static> {
    ScheduledRoute {
        scope: SCOPE,
        id: "sched_one",
        name: "opening",
        binding: "rev1",
        kind: Kind::Rebake,
        reference: "page:home",
    }
}

fn admit(queue: &dyn JobQueue, execution: &str, allowed: bool) -> Result<String> {
    route().admit(
        &VerifiedOccurrence {
            namespace: &SCOPE.namespace()?,
            id: "sched_one",
            name: "opening",
            binding: "rev1",
            execution,
        },
        queue,
        |_| Ok(allowed),
    )
}

struct HostQueue(Scope<'static>);

impl JobQueue for HostQueue {
    fn scope(&self) -> Scope<'_> {
        self.0
    }
    fn publish(&self, job: &Job) -> Result<String> {
        assert_eq!(job.reference, "page:home");
        assert_eq!(job.kind, Kind::Rebake);
        self.0.operation(job)
    }
    fn poll(&self, _: &mut dyn FnMut(&Delivery) -> Decision) -> Result<Poll> {
        Ok(Poll::Idle)
    }
}

#[test]
fn route_matches_all_scope_dimensions_and_current_binding() {
    let queue = HostQueue(SCOPE);
    let id = admit(&queue, "run1", true).unwrap();
    assert_eq!(admit(&queue, "run1", true).unwrap(), id);
    assert_ne!(admit(&queue, "run2", true).unwrap(), id);
    assert_eq!(admit(&queue, "run1", false), Err(Error::Permission));
    assert_eq!(admit(&queue, " ", true), Err(Error::Mismatch));
    for scope in [
        Scope {
            application: "other",
            ..SCOPE
        },
        Scope {
            tenant: "other",
            ..SCOPE
        },
        Scope {
            principal: "other",
            ..SCOPE
        },
        Scope {
            queue: "other",
            ..SCOPE
        },
    ] {
        assert_eq!(admit(&HostQueue(scope), "run1", true), Err(Error::Mismatch));
        assert_ne!(scope.namespace(), SCOPE.namespace());
    }
    let event = VerifiedOccurrence {
        namespace: &SCOPE.namespace().unwrap(),
        id: "sched_one",
        name: "opening",
        binding: "rev1",
        execution: "run1",
    };
    for changed in [
        VerifiedOccurrence {
            namespace: "other",
            ..event
        },
        VerifiedOccurrence {
            id: "replacement",
            ..event
        },
        VerifiedOccurrence {
            name: "other",
            ..event
        },
        VerifiedOccurrence {
            binding: "rev2",
            ..event
        },
    ] {
        assert_eq!(
            route().admit(&changed, &queue, |_| panic!()),
            Err(Error::Mismatch)
        );
    }
}

#[test]
fn validate_references_and_scopes_without_storage() {
    for invalid in ["", "a b", "a\nb", "🔑", &"x".repeat(257)] {
        assert_eq!(
            Scope {
                tenant: invalid,
                ..SCOPE
            }
            .partition(),
            Err(Error::Invalid)
        );
        let job = Job {
            kind: Kind::Task,
            reference: invalid.into(),
            key: "key".into(),
        };
        assert_eq!(SCOPE.operation(&job), Err(Error::Invalid));
    }
}

#[cfg(feature = "sqlite-queues")]
mod local {
    use super::*;
    use rusqlite::Connection;
    use std::cell::Cell;

    fn worker(db: &Connection) -> SqliteQueue<'_> {
        SqliteQueue::new(db, SCOPE, Options::default(), &|_, _| true).unwrap()
    }

    fn expire(db: &Connection) {
        db.execute_batch(
            "UPDATE zero_queue_jobs SET available = 0 WHERE settled = 0;
            UPDATE zero_queue_receipts SET expires = 0 WHERE status = 'pending';",
        )
        .unwrap();
    }

    fn never(_: &Delivery) -> Decision {
        panic!("unexpected handler")
    }

    #[test]
    fn rechecks_before_schema_and_before_application_code() {
        let db = Connection::open_in_memory().unwrap();
        let calls = Cell::new(0);
        let allow = |scope: Scope<'_>, _: Access| {
            assert_eq!(scope, SCOPE);
            calls.set(calls.get() + 1);
            calls.get() == 2
        };
        let queue = SqliteQueue::new(&db, SCOPE, Options::default(), &allow).unwrap();
        assert_eq!(admit(&queue, "one", true), Err(Error::Permission));
        let count: i64 = db
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE name LIKE 'zero_queue_%'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(count, 0);
        let other = worker(&db);
        admit(&other, "one", true).unwrap();
        assert_eq!(queue.poll(&mut never), Err(Error::Permission));
        assert_eq!(calls.get(), 3);
        expire(&db);
        assert_eq!(other.poll(&mut |_| Decision::Ack), Ok(Poll::Ack));
        db.execute_batch("BEGIN").unwrap();
        assert_eq!(admit(&other, "two", true), Err(Error::Unavailable));
        assert_eq!(other.poll(&mut never), Err(Error::Unavailable));
        db.execute_batch("COMMIT").unwrap();
        assert_eq!(other.poll(&mut never), Ok(Poll::Idle));
    }

    #[test]
    fn malformed_foreign_and_rejected_jobs_leave_reason_codes() {
        for (expr, reason) in [
            ("'{'", "malformed"),
            ("json_set(body,'$.job.key','wrong')", "malformed"),
            ("json_set(body,'$.job.extra','private')", "malformed"),
            (
                "json_set(body,'$.job',json_array('rebake','page:home','wrong'))",
                "malformed",
            ),
            ("json_set(body,'$.partition','other')", "foreign"),
            ("printf('%5000s', ' ')", "malformed"),
            ("body", "rejected"),
        ] {
            let db = Connection::open_in_memory().unwrap();
            let queue = worker(&db);
            admit(&queue, "one", true).unwrap();
            db.execute(&format!("UPDATE zero_queue_jobs SET body = {expr}"), [])
                .unwrap();
            assert_eq!(
                queue.poll(&mut |_| {
                    assert_eq!(reason, "rejected");
                    Decision::Reject
                }),
                Ok(Poll::Quarantined)
            );
            let actual: String = db
                .query_row(
                    "SELECT reason FROM zero_queue_receipts WHERE status='quarantined'",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(actual, reason);
            assert_eq!(queue.poll(&mut never), Ok(Poll::Idle));
        }
    }

    #[test]
    fn limits_attempts_and_fences_old_receipts() {
        let db = Connection::open_in_memory().unwrap();
        let options = Options {
            max_attempts: 2,
            retry_seconds: 10,
        };
        let queue = SqliteQueue::new(&db, SCOPE, options, &|_, _| true).unwrap();
        let op = admit(&queue, "one", true).unwrap();
        assert_eq!(
            queue.poll(&mut |d| {
                assert_eq!(d.operation_id, op);
                assert_eq!(queue.poll(&mut never), Ok(Poll::Idle));
                Decision::Retry
            }),
            Ok(Poll::Retry)
        );
        assert_eq!(queue.poll(&mut never), Ok(Poll::Idle));
        expire(&db);
        assert_eq!(
            queue.poll(&mut |d| {
                assert_eq!(d.attempt, 2);
                Decision::Retry
            }),
            Ok(Poll::Quarantined)
        );
        let actual: String = db
            .query_row("SELECT reason FROM zero_queue_receipts", [], |r| r.get(0))
            .unwrap();
        assert_eq!(actual, "exhausted");
        admit(&queue, "two", true).unwrap();
        assert_eq!(
            queue.poll(&mut |_| {
                expire(&db);
                assert_eq!(worker(&db).poll(&mut |_| Decision::Ack), Ok(Poll::Ack));
                Decision::Ack
            }),
            Err(Error::LeaseLost)
        );
    }

    #[test]
    #[ignore = "requires Node and the built TypeScript queue package"]
    fn switch_producers_recover_and_fence_across_processes() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("jobs.db");
        let node = |mode: &str, arg: &str| {
            let result = std::process::Command::new("node")
                .arg(concat!(
                    env!("CARGO_MANIFEST_DIR"),
                    "/../../packages/plugins/queue/test/queue-worker.mjs"
                ))
                .arg(&file)
                .args([mode, arg])
                .output()
                .unwrap();
            assert!(
                result.status.success(),
                "{}",
                String::from_utf8_lossy(&result.stderr)
            );
            String::from_utf8(result.stdout).unwrap()
        };
        let op = node("publish", "one");
        {
            let db = Connection::open(&file).unwrap();
            let queue = worker(&db);
            assert_eq!(admit(&queue, "one", true).unwrap(), op);
            assert_eq!(
                queue.poll(&mut |d| {
                    assert_eq!(d.attempt, 1);
                    assert_eq!(d.operation_id, op);
                    assert_eq!(d.job.reference, "page:home");
                    Decision::Retry
                }),
                Ok(Poll::Retry)
            );
            expire(&db);
        }
        assert_eq!(node("ack", &op), "2");
        let db = Connection::open(&file).unwrap();
        let queue = worker(&db);
        db.execute(
            "UPDATE zero_queue_jobs SET settled = 0, available = 0 WHERE operation = ?",
            [&op],
        )
        .unwrap();
        assert_eq!(queue.poll(&mut never), Ok(Poll::Duplicate));
        let op = admit(&queue, "two", true).unwrap();
        assert_eq!(node("publish", "two"), op);
        assert_eq!(node("retry", &op), "1");
        expire(&db);
        assert_eq!(
            queue.poll(&mut |d| {
                assert_eq!(d.operation_id, op);
                assert_eq!(d.attempt, 2);
                node("idle", "");
                expire(&db);
                assert_eq!(node("ack", &op), "3");
                Decision::Ack
            }),
            Err(Error::LeaseLost)
        );
        node("idle", "");
        let op = admit(&queue, "three", true).unwrap();
        assert_eq!(queue.poll(&mut |_| Decision::Reject), Ok(Poll::Quarantined));
        db.execute(
            "UPDATE zero_queue_jobs SET settled = 0, available = 0 WHERE operation = ?",
            [&op],
        )
        .unwrap();
        node("duplicate", "");
        assert_eq!(queue.poll(&mut never), Ok(Poll::Idle));
    }
}
