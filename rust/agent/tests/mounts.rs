//! 063 FR-023–025. Reusable packages share a turn budget and keep independent authority.
#![cfg(feature = "catalog")]

use ever_zero_agent::{
    GenerationFailed, MemoryStore, Runtime, Scope, Status,
    catalog::{Binding, Caller, CatalogAgent, Decision, Entry, Grant, Plan, Policy, Step},
    mounts::{MountedPolicy, ToolMount, ToolMountId},
};
use serde_json::json;
use std::sync::{
    Arc,
    atomic::{AtomicBool, AtomicUsize, Ordering::SeqCst},
};

fn owner() -> Scope {
    Scope::new("desk", "north", "reader").unwrap()
}
fn id(name: &str) -> ToolMountId {
    ToolMountId {
        name: name.into(),
        extension: "books".into(),
        revision: "v1".into(),
    }
}
fn entry(name: &str) -> Entry {
    Entry {
        name: name.into(),
        usage: "Supply a code".into(),
        description: "Search".into(),
        validate: Box::new(|input| {
            if input["code"] == 11 {
                Ok(json!({"code":11}))
            } else {
                Err(GenerationFailed)
            }
        }),
        execute: Box::new(|_| panic!("unexpected call")),
    }
}

#[derive(Clone, Default)]
struct Host {
    staff_revoked: Arc<AtomicBool>,
    loads: Arc<AtomicUsize>,
    executions: Arc<AtomicUsize>,
    phase: &'static str,
}

impl Host {
    fn mount(&self, name: &str) -> ToolMount {
        let auth = self.clone();
        let host = self.clone();
        ToolMount::new(
            id(name),
            move |caller, id| {
                assert_eq!(caller.scope.principal(), "reader");
                id.name != "staff" || !auth.staff_revoked.load(SeqCst)
            },
            move |instance| {
                host.loads.fetch_add(1, SeqCst);
                assert_eq!(
                    instance.state_prefix,
                    instance.id.state_prefix(&owner(), "s").unwrap()
                );
                let name = instance.id.name.clone();
                if name == "staff" && host.phase == "load" {
                    host.staff_revoked.store(true, SeqCst);
                }
                let host = host.clone();
                let mut tool = entry("lookup");
                tool.execute = Box::new(move |args| {
                    assert_eq!(args, &json!({"code":11}));
                    host.executions.fetch_add(1, SeqCst);
                    if name == "staff" && host.phase == "execute" {
                        host.staff_revoked.store(true, SeqCst);
                    }
                    Ok(json!(name))
                });
                Ok(vec![tool])
            },
        )
    }
}

impl Policy for Host {
    fn select(&self, _: Caller<'_>) -> Result<Vec<Entry>, GenerationFailed> {
        Ok(if self.phase == "collision" {
            vec![entry("staff.lookup")]
        } else {
            vec![]
        })
    }
    fn authorize(&self, _: Caller<'_>, grant: Grant<'_>) -> bool {
        if let Grant::Invoke("staff.lookup", args) = grant {
            assert_eq!(args, &json!({"code":11}));
            if self.phase == "authorize" {
                self.staff_revoked.store(true, SeqCst);
            }
        }
        true
    }
    fn plan(&self, _: Caller<'_>, step: usize, _: usize) -> Result<Plan, GenerationFailed> {
        Ok(Plan {
            namespaces: (step >= 3).then(|| vec!["public".into()]),
            keep: None,
        })
    }
}

#[test]
fn discovery_step_changes_replay_and_revocation() {
    for phase in ["active", "authorize", "execute"] {
        let policy = Host {
            phase,
            ..Host::default()
        };
        let mounted = MountedPolicy::new(
            policy.clone(),
            vec![policy.mount("public"), policy.mount("staff")],
        )
        .unwrap();
        let model = CatalogAgent(move |step: Step<'_>| {
            let last = || &step.observations.last().unwrap().result;
            let call =
                |name| Decision::Call(json!({"name":name,"input":{"code":11,"extra":false}}));
            Ok(match step.index {
                0 => call("staff.lookup"),
                1 => {
                    assert_eq!(last()["ok"], false);
                    Decision::Search(json!({"query":"lookup"}))
                }
                2 => {
                    assert_eq!(last()["data"][0]["name"], "public.lookup");
                    assert_eq!(last()["data"][1]["name"], "staff.lookup");
                    call("staff.lookup")
                }
                3 => {
                    if phase == "active" {
                        assert_eq!(last()["data"], "staff");
                    } else {
                        assert_eq!(last()["ok"], false);
                        assert!(last().get("data").is_none());
                    }
                    call("staff.lookup")
                }
                4 => {
                    assert_eq!(last()["ok"], false);
                    call("public.lookup")
                }
                _ => {
                    assert_eq!(last()["data"], "public");
                    Decision::Answer("done".into())
                }
            })
        });
        let runtime = Runtime::new(model, MemoryStore::default())
            .with_catalog(Binding::new(mounted))
            .unwrap();
        runtime.open(&owner(), "s").unwrap();
        for _ in 0..2 {
            assert_eq!(
                runtime.send(&owner(), "s", "lookup", "one").unwrap().status,
                Status::Completed
            );
        }
        assert_eq!(policy.loads.load(SeqCst), 2);
        assert_eq!(
            policy.executions.load(SeqCst),
            if phase == "authorize" { 1 } else { 2 }
        );
    }
}

#[test]
fn hidden_revoked_and_colliding_mounts() {
    let owner = owner();
    let caller = Caller {
        scope: &owner,
        session: "s",
        receipt: "r",
    };
    let host = Host {
        phase: "load",
        ..Host::default()
    };
    let policy = MountedPolicy::new(host.clone(), vec![host.mount("staff")]).unwrap();
    assert!(policy.select(caller).unwrap().is_empty());
    assert!(policy.select(caller).unwrap().is_empty());
    assert_eq!(host.loads.load(SeqCst), 1);
    let collision = Host {
        phase: "collision",
        ..host.clone()
    };
    assert!(
        MountedPolicy::new(collision, vec![host.mount("staff")])
            .unwrap()
            .select(caller)
            .is_err()
    );
    assert!(MountedPolicy::new(host.clone(), vec![host.mount("a"), host.mount("a")]).is_err());
    for name in ["", "a.b", "Bad"] {
        assert!(MountedPolicy::new(host.clone(), vec![host.mount(name)]).is_err());
    }
    for name in ["public.lookup", "lookup"] {
        let mount = ToolMount::new(
            id("staff"),
            |_, _| true,
            move |_| Ok(vec![entry(name), entry("lookup")]),
        );
        assert!(
            MountedPolicy::new(host.clone(), vec![mount])
                .unwrap()
                .select(caller)
                .is_err()
        );
    }
}

#[test]
fn state_is_bound_to_package_revision_and_caller() {
    let prefix = |id: ToolMountId| id.state_prefix(&owner(), "s").unwrap();
    let key = prefix(id("staff"));
    assert_ne!(key, prefix(id("public")));
    assert_ne!(
        key,
        prefix(ToolMountId {
            extension: "maps".into(),
            ..id("staff")
        })
    );
    assert_ne!(
        key,
        prefix(ToolMountId {
            revision: "v2".into(),
            ..id("staff")
        })
    );
    assert_ne!(key, id("staff").state_prefix(&owner(), "t").unwrap());
    assert_ne!(
        key,
        id("staff")
            .state_prefix(&Scope::new("desk", "south", "reader").unwrap(), "s")
            .unwrap()
    );
    let bad = ToolMountId {
        revision: "v1.".repeat(22),
        ..id("staff")
    };
    assert!(bad.state_prefix(&owner(), "s").is_err());
}
