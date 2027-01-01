//! 072 T001–002. One private journal with Rust and TypeScript workers.
use ever_zero_agent::sandboxes::*;

fn owner() -> Owner<'static> {
    Owner {
        installation: "books",
        tenant: "site",
        principal: "Zoë",
        session: "desk-1",
    }
}

#[test]
fn scope_and_input_contract() {
    assert_eq!(
        owner().slot().unwrap(),
        "a03c7c9812cc4fd5351cb829bda6f27a0c383cee97533721f142a26771e1edae"
    );
    let other = Owner {
        principal: "Zo",
        session: "ëdesk-1",
        ..owner()
    };
    assert_ne!(other.slot(), owner().slot());
    assert_eq!(
        Owner {
            tenant: "\u{feff}",
            ..owner()
        }
        .slot(),
        Err(Failure::Invalid)
    );
    assert_eq!(
        Request::Start(None).validate("other", 999),
        Err(Failure::Invalid)
    );
    assert_eq!(
        Request::Start(Some("a\0b")).validate("other", 1000),
        Err(Failure::Invalid)
    );
    assert_eq!(
        Request::Resume("no-id").validate("other", 1000),
        Err(Failure::Invalid)
    );
}

#[cfg(feature = "sqlite")]
mod sqlite {
    use super::*;
    use std::{path::Path, process::Command};

    fn journal(path: &Path) -> SqlitePlacements {
        SqlitePlacements::new(rusqlite::Connection::open(path).unwrap()).unwrap()
    }
    fn claim(db: &mut SqlitePlacements, request: Request<'_>, job: Job) -> Claim {
        let c = db
            .begin(&owner(), "local", request, 60000)
            .unwrap()
            .unwrap();
        assert_eq!(c.job, job);
        c
    }

    #[test]
    fn rejects_duplicates_and_ambiguous_release() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("db");
        let mut a = journal(&path);
        let mut b = journal(&path);
        let start = Request::Start(None);
        let w = claim(&mut a, start, Job::Create);
        assert!(matches!(
            b.begin(&owner(), "local", start, 1000),
            Err(Failure::Busy)
        ));
        assert_eq!(a.finish(&w, Commit::Paused), Err(Failure::Invalid));
        a.finish(&w, Commit::Failed).unwrap();
        let next = claim(&mut b, start, Job::Recover);
        assert_eq!(a.finish(&w, Commit::Ready("vm1")), Err(Failure::Stale));
        b.finish(&next, Commit::Ready("vm1")).unwrap();
        assert!(matches!(
            a.begin(&owner(), "other", start, 1000),
            Err(Failure::Policy)
        ));
        let resume = Request::Resume(&w.generation);
        let live = claim(&mut a, resume, Job::Attach);
        assert_eq!(a.finish(&live, Commit::Ready("vm2")), Err(Failure::Invalid));
        a.finish(&live, Commit::Ready("vm1")).unwrap();
        let end = claim(&mut b, Request::End(None), Job::End);
        b.finish(&end, Commit::Failed).unwrap();
        assert!(matches!(
            a.begin(&owner(), "local", resume, 1000),
            Err(Failure::Uncertain)
        ));
        let retry = claim(&mut a, Request::End(Some(&w.generation)), Job::End);
        a.finish(&retry, Commit::Ended).unwrap();
        assert!(matches!(
            b.begin(&owner(), "local", resume, 1000),
            Err(Failure::Gone)
        ));
        let replacement = claim(&mut a, start, Job::Create);
        assert_ne!(replacement.generation, w.generation);
        assert!(matches!(
            b.begin(&owner(), "local", resume, 1000),
            Err(Failure::Stale)
        ));
    }

    #[test]
    #[ignore = "build @ever-zero/sandbox-hosted and use Node with node:sqlite"]
    fn interleaves_independent_hosts() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("db");
        let mut db = journal(&path);
        let original = claim(&mut db, Request::Start(Some("v1")), Job::Create);
        let id = original.generation.as_str();
        let node = |step: &str| {
            assert!(
                Command::new("node")
                    .arg(concat!(
                        env!("CARGO_MANIFEST_DIR"),
                        "/../../packages/plugins/sandbox-hosted/test/placement-worker.mjs"
                    ))
                    .arg(&path)
                    .arg(step)
                    .arg(id)
                    .status()
                    .unwrap()
                    .success()
            );
        };
        node("busy");
        db.finish(&original, Commit::Failed).unwrap();
        node("recover");
        let live = claim(&mut db, Request::Resume(id), Job::Attach);
        assert_eq!(live.template.as_deref(), Some("v1"));
        assert_eq!(live.machine.as_deref(), Some("vm1"));
        db.finish(&live, Commit::Ready("vm1")).unwrap();
        let idle = claim(&mut db, Request::Idle(Some(id)), Job::Pause);
        db.finish(&idle, Commit::Paused).unwrap();
        node("wake");
        assert!(matches!(
            db.begin(&owner(), "local", Request::Resume(id), 1000),
            Err(Failure::Uncertain)
        ));
        let retry = claim(&mut db, Request::End(None), Job::End);
        db.finish(&retry, Commit::Ended).unwrap();
        let fresh = claim(&mut db, Request::Start(None), Job::Create);
        db.finish(&fresh, Commit::Ready("vm2")).unwrap();
        node("stale");
    }
}

#[cfg(feature = "sqlite")]
mod native {
    use super::*;
    use std::time::Instant;

    #[derive(Default)]
    struct Fleet {
        creates: usize,
        suspended: bool,
        isolated: bool,
        allocated: Option<String>,
        error: Option<Failure>,
    }

    impl Driver for Fleet {
        type Connection = String;
        fn backend(&self) -> &str {
            "private"
        }
        fn denies_network(&self) -> bool {
            self.isolated
        }
        fn create(&mut self, target: Target<'_>) -> Result<String, Failure> {
            assert!(target.deadline > Instant::now());
            self.creates += 1;
            self.allocated = Some(target.generation.to_owned());
            Err(Failure::Unavailable)
        }
        fn locate(&mut self, target: Target<'_>) -> Result<Option<String>, Failure> {
            assert_eq!(self.allocated.as_deref(), Some(target.generation));
            Ok(Some("vm".to_owned()))
        }
        fn attach(&mut self, target: Target<'_>, machine: &str) -> Result<String, Failure> {
            assert_eq!(self.allocated.as_deref(), Some(target.generation));
            assert_eq!(target.template, Some("seed"));
            self.suspended = false;
            if let Some(error) = self.error.take() {
                return Err(error);
            }
            Ok(machine.to_owned())
        }
        fn pause(&mut self, _: Target<'_>, machine: &str) -> Result<(), Failure> {
            assert_eq!(machine, "vm");
            self.suspended = true;
            Ok(())
        }
        fn end(&mut self, target: Target<'_>, _: &str) -> Result<(), Failure> {
            assert_eq!(self.allocated.take().as_deref(), Some(target.generation));
            Ok(())
        }
    }

    #[test]
    fn drives_a_private_backend_without_a_service_process() {
        let mut db =
            SqlitePlacements::new(rusqlite::Connection::open_in_memory().unwrap()).unwrap();
        let mut pool = Fleet::default();
        let start = Request::Start(Some("seed"));
        assert!(matches!(
            manage(&mut db, &mut pool, &owner(), start, 2000),
            Err(Failure::Policy)
        ));
        pool.isolated = true;
        assert!(matches!(
            manage(&mut db, &mut pool, &owner(), start, 2000),
            Err(Failure::Unavailable)
        ));
        let live = manage(&mut db, &mut pool, &owner(), Request::Start(None), 2000)
            .unwrap()
            .unwrap();
        assert_eq!(live.connection, "vm");
        let idle = Request::Idle(Some(&live.generation));
        let resume = Request::Resume(&live.generation);
        manage(&mut db, &mut pool, &owner(), idle, 2000).unwrap();
        assert!(pool.suspended);
        pool.error = Some(Failure::Unavailable);
        assert!(matches!(
            manage(&mut db, &mut pool, &owner(), resume, 2000),
            Err(Failure::Unavailable)
        ));
        assert!(!pool.suspended);
        manage(&mut db, &mut pool, &owner(), idle, 2000).unwrap();
        assert!(pool.suspended);
        assert_eq!(
            manage(&mut db, &mut pool, &owner(), resume, 2000)
                .unwrap()
                .unwrap()
                .generation,
            live.generation
        );
        for _ in 0..2 {
            manage(&mut db, &mut pool, &owner(), Request::End(None), 2000).unwrap();
        }
        assert!(pool.allocated.is_none());
        assert!(matches!(
            manage(&mut db, &mut pool, &owner(), resume, 2000),
            Err(Failure::Gone)
        ));
        assert_eq!(pool.creates, 1);
    }

    #[test]
    fn cancellation_keeps_the_lease_and_loss_never_recreates_on_resume() {
        for error in [Failure::Cancelled, Failure::Gone] {
            let mut db =
                SqlitePlacements::new(rusqlite::Connection::open_in_memory().unwrap()).unwrap();
            let mut pool = Fleet {
                isolated: true,
                ..Fleet::default()
            };
            let start = Request::Start(Some("seed"));
            let _ = manage(&mut db, &mut pool, &owner(), start, 2000);
            let session = manage(&mut db, &mut pool, &owner(), start, 2000)
                .unwrap()
                .unwrap();
            let resume = Request::Resume(&session.generation);
            pool.error = Some(error);
            assert_eq!(
                manage(&mut db, &mut pool, &owner(), resume, 2000).err(),
                Some(error)
            );
            let next = if error == Failure::Gone {
                Failure::Gone
            } else {
                Failure::Busy
            };
            assert_eq!(
                manage(&mut db, &mut pool, &owner(), resume, 2000).err(),
                Some(next)
            );
            assert_eq!(pool.creates, 1);
        }
    }
}
