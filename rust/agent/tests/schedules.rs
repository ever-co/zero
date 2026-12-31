//! 059 FR-004. Shared timing and independent native workers.
#![cfg(feature = "schedules")]
use ever_zero_agent::schedules::*;
use serde_json::Value;

#[test]
fn shared_calendar_decisions() {
    let cases: Value = serde_json::from_str(include_str!(
        "../../../docs/specs/059-agent-operations/cadence-v1.json"
    ))
    .unwrap();
    for row in cases.as_array().unwrap() {
        let when: Cadence = serde_json::from_value(row["when"].clone()).unwrap();
        let decision = when
            .normalized()
            .and_then(|v| v.due(row["completed"].as_u64()));
        if row["invalid"] == true {
            assert_eq!(decision, Err(Error::Invalid), "{row}");
        } else {
            assert_eq!(decision, Ok(row["due"].as_u64()), "{row}");
        }
    }
}

#[cfg(feature = "sqlite")]
mod sqlite {
    use super::*;
    use rusqlite::Connection;
    use std::cell::Cell;

    const OWNER: Owner<'static> = Owner {
        application: "desk",
        tenant: "north",
        principal: "Zoë",
    };
    const START: u64 = 1_772_892_000_000;
    const LIMITS: Options = Options {
        lease_ms: 100,
        retry_ms: 20,
    };

    fn worker(db: Connection) -> SqliteScheduler {
        SqliteScheduler::new(db, "desk", LIMITS).unwrap()
    }

    fn once() -> Schedule {
        Schedule {
            id: "pickup".into(),
            message: "Ready 📚\n\"North\"".into(),
            when: Cadence::Once { at: START },
        }
    }

    #[test]
    fn keep_static_and_dynamic_work_and_owners_separate() {
        let scheduler = worker(Connection::open_in_memory().unwrap());
        assert!(
            scheduler
                .for_caller(Owner {
                    application: "other",
                    ..OWNER
                })
                .is_err()
        );
        let own = scheduler.for_caller(OWNER).unwrap();
        let other = scheduler
            .for_caller(Owner {
                principal: "reader",
                ..OWNER
            })
            .unwrap();
        assert!(scheduler.declare(OWNER, &once()).unwrap());
        assert!(own.create(&once()).unwrap());
        assert!(!own.create(&once()).unwrap());
        assert!(other.entries().unwrap().is_empty());
        assert!(!other.cancel("pickup").unwrap());
        assert_eq!(
            own.create(&Schedule {
                message: "different".into(),
                ..once()
            }),
            Err(Error::Conflict)
        );
        assert_eq!(
            own.create(&Schedule {
                id: "\n".into(),
                ..once()
            }),
            Err(Error::Invalid)
        );
        assert_eq!(
            own.create(&Schedule {
                message: "📚".repeat(2049),
                ..once()
            }),
            Err(Error::Invalid)
        );
        assert_eq!(own.entries().unwrap().len(), 2);
        assert!(own.cancel("pickup").unwrap());
        assert!(!own.create(&once()).unwrap());
        let result = scheduler
            .tick(
                10,
                || START,
                |job, renew| {
                    assert_eq!(job.source, Source::Static);
                    assert!(renew());
                    Dispatch::Delivered
                },
            )
            .unwrap();
        assert_eq!(result.len(), 1);
        assert_eq!(result[0].status, Outcome::Delivered);
        assert!(scheduler.claim(START).unwrap().is_none());
        assert!(
            scheduler
                .tick(101, || START, |_, _| unreachable!())
                .is_err()
        );
    }

    #[test]
    fn interval_retry_and_cutoff_do_not_drain_new_work() {
        let scheduler = worker(Connection::open_in_memory().unwrap());
        let call = scheduler.for_caller(OWNER).unwrap();
        call.create(&Schedule {
            when: Cadence::Interval {
                start_at: START,
                every_ms: 1000,
            },
            ..once()
        })
        .unwrap();
        let first = scheduler.tick(1, || START, |_, _| Dispatch::Retry).unwrap();
        assert_eq!(first[0].status, Outcome::Retry);
        assert!(scheduler.claim(START + 19).unwrap().is_none());
        let clock = Cell::new(START + 3910);
        let mut count = 0;
        let second = scheduler
            .tick(
                10,
                || clock.get(),
                |job, renew| {
                    assert_eq!(job.occurrence_id, first[0].occurrence_id);
                    assert_eq!(job.attempt, 2);
                    count += 1;
                    call.create(&Schedule {
                        id: "new".into(),
                        when: Cadence::Once { at: START + 3911 },
                        ..once()
                    })
                    .unwrap();
                    clock.set(START + 3920);
                    assert!(renew());
                    Dispatch::Delivered
                },
            )
            .unwrap();
        assert_eq!(count, 1);
        assert_eq!(second[0].status, Outcome::Delivered);
        let rows = call.entries().unwrap();
        assert_eq!(
            rows.iter()
                .find(|r| r.schedule.id == "pickup")
                .unwrap()
                .due_at,
            Some(START + 4000)
        );
        assert_eq!(
            scheduler
                .claim(clock.get())
                .unwrap()
                .unwrap()
                .delivery()
                .schedule
                .id,
            "new"
        );
    }

    #[test]
    fn authorization_outage_retries_but_revocation_settles_without_dispatch() {
        let scheduler = worker(Connection::open_in_memory().unwrap());
        let caller = scheduler.for_caller(OWNER).unwrap();
        caller.create(&once()).unwrap();
        let retry = scheduler
            .tick_authorized(
                1,
                || START,
                |_| Err(Error::Unavailable),
                |_, _| unreachable!(),
            )
            .unwrap();
        assert_eq!(retry[0].status, Outcome::Retry);
        let denied = scheduler
            .tick_authorized(
                1,
                || START + 20,
                |job| {
                    assert_eq!(job.principal, OWNER.principal);
                    Ok(false)
                },
                |_, _| unreachable!(),
            )
            .unwrap();
        assert_eq!(denied[0].occurrence_id, retry[0].occurrence_id);
        assert_eq!(denied[0].status, Outcome::Denied);
        assert!(!caller.resume("pickup").unwrap());
        assert!(scheduler.claim(START + 100).unwrap().is_none());
    }

    #[test]
    fn pause_fences_delivery_and_cancellation_remains_terminal() {
        let scheduler = worker(Connection::open_in_memory().unwrap());
        let caller = scheduler.for_caller(OWNER).unwrap();
        caller.create(&once()).unwrap();
        let tick = scheduler
            .tick_authorized(
                1,
                || START,
                |_| {
                    assert!(caller.pause("pickup").unwrap());
                    Ok(true)
                },
                |_, _| unreachable!(),
            )
            .unwrap();
        assert_eq!(tick[0].status, Outcome::LeaseLost);
        assert!(caller.cancel("pickup").unwrap());
        assert!(!caller.resume("pickup").unwrap());
        assert!(scheduler.claim(START + 999).unwrap().is_none());
    }

    #[test]
    fn competing_workers_claim_once_and_cancel_in_flight() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("jobs");
        let scheduler = worker(Connection::open(&file).unwrap());
        let caller = scheduler.for_caller(OWNER).unwrap();
        caller.create(&once()).unwrap();
        let barrier = std::sync::Arc::new(std::sync::Barrier::new(2));
        let handles = [0, 1].map(|_| {
            let other = worker(Connection::open(&file).unwrap());
            let start = barrier.clone();
            std::thread::spawn(move || {
                start.wait();
                other
                    .claim(START)
                    .unwrap()
                    .map(|lease| lease.delivery().occurrence_id.clone())
            })
        });
        let winners = handles
            .into_iter()
            .filter_map(|h| h.join().unwrap())
            .collect::<Vec<_>>();
        assert_eq!(winners.len(), 1);
        assert!(scheduler.claim(START + 99).unwrap().is_none());
        let next = scheduler.claim(START + 100).unwrap().unwrap();
        assert_eq!(next.delivery().occurrence_id, winners[0]);
        assert!(caller.cancel("pickup").unwrap());
        assert!(!next.renew(START + 101).unwrap());
        assert_eq!(
            next.settle(START + 101, Dispatch::Delivered)
                .unwrap()
                .status,
            Outcome::LeaseLost
        );
    }

    #[test]
    #[ignore = "requires Node, tsx and built runtime-native"]
    fn switch_languages_on_retry_expiry_and_cancellation() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("shared.db");
        let node = |mode: &str, expected: &str| {
            let result = std::process::Command::new("node")
                .args(["--import", "tsx"])
                .arg(concat!(
                    env!("CARGO_MANIFEST_DIR"),
                    "/../../packages/plugins/runtime-native/test/schedule-worker.mjs"
                ))
                .arg(&file)
                .args([mode, expected])
                .output()
                .unwrap();
            assert!(
                result.status.success(),
                "{}",
                String::from_utf8_lossy(&result.stderr)
            );
            String::from_utf8(result.stdout).unwrap()
        };
        let id = node("fail", "");
        let scheduler = worker(Connection::open(&file).unwrap());
        let caller = scheduler.for_caller(OWNER).unwrap();
        assert!(!caller.create(&once()).unwrap());
        assert!(scheduler.claim(START + 19).unwrap().is_none());
        node("pause", "");
        assert!(scheduler.claim(START + 20).unwrap().is_none());
        assert!(caller.resume("pickup").unwrap());
        assert!(caller.pause("pickup").unwrap());
        node("resume", "");
        let results = scheduler
            .tick(
                10,
                || START + 20,
                |job, renew| {
                    assert_eq!(job.occurrence_id, id);
                    assert_eq!(job.schedule, once());
                    assert_eq!(job.due_at, START);
                    assert_eq!(job.attempt, 2);
                    assert!(renew());
                    Dispatch::Delivered
                },
            )
            .unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].status, Outcome::Delivered);
        let local = Schedule {
            id: "open".into(),
            message: "Open".into(),
            when: Cadence::Cron {
                start_at: START,
                cron: "0  9 * * *".into(),
                timezone: Some("America/New_York".into()),
            },
        };
        assert!(scheduler.declare(OWNER, &local).unwrap());
        let lease = scheduler.claim(START + 21).unwrap().unwrap();
        assert!(lease.renew(START + 70).unwrap());
        node("takeover", &lease.delivery().occurrence_id);
        assert!(!lease.renew(START + 171).unwrap());
        assert_eq!(
            lease
                .settle(START + 171, Dispatch::Delivered)
                .unwrap()
                .status,
            Outcome::LeaseLost
        );
        let tomorrow = START + 23 * 3600 * 1000;
        let lease = scheduler.claim(tomorrow).unwrap().unwrap();
        assert_eq!(lease.delivery().due_at, tomorrow);
        assert_eq!(lease.delivery().attempt, 1);
        node("cancel", "");
        assert_eq!(
            lease.settle(tomorrow, Dispatch::Retry).unwrap().status,
            Outcome::LeaseLost
        );
        assert!(
            caller
                .entries()
                .unwrap()
                .iter()
                .all(|entry| entry.status != Status::Active)
        );
    }
}
