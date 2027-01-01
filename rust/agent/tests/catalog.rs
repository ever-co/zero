//! Discovery, approval and cancellation across real runtime reservations.
#![cfg(feature = "catalog")]

use ever_zero_agent::{
    AgentProvider, Answer, Error, GenerationFailed, HistoryRecap, InputKind, InputRequest,
    Interaction, InteractionContext, InteractionPolicy, MemoryStore, RoutedAgent, Runtime, Scope,
    SessionStore, Status, TokenWindow, Turn, WindowedAgent,
    catalog::{Binding, Caller, CatalogAgent, Decision, Entry, Grant, Plan, Policy, Step},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::{
    Arc,
    atomic::{AtomicUsize, Ordering},
};

#[derive(Deserialize)]
struct Cases {
    entries: Vec<(String, String)>,
    denied: Vec<String>,
    queries: Vec<(String, Option<Value>, Value)>,
}
fn cases() -> Cases {
    serde_json::from_str(include_str!(
        "../../../docs/specs/063-turn-composition/catalog-v1.json"
    ))
    .unwrap()
}
fn owner() -> Scope {
    Scope::new("desk", "north", "reader").unwrap()
}

#[derive(Clone, Default)]
struct Registry {
    selected: Arc<AtomicUsize>,
    called: Arc<AtomicUsize>,
    mode: &'static str,
    cancel: Option<MemoryStore>,
}
impl Policy for Registry {
    fn select(&self, caller: Caller<'_>) -> Result<Vec<Entry>, GenerationFailed> {
        assert_eq!(caller.scope.principal(), "reader");
        assert_eq!(caller.session, "s");
        assert!(!caller.receipt.is_empty());
        self.selected.fetch_add(1, Ordering::SeqCst);
        let mut entries = cases().entries;
        match self.mode {
            "duplicate" => entries.push(entries[0].clone()),
            "oversize" => {
                entries = (0..40)
                    .map(|i| (format!("atlas.entry{i}"), "界".repeat(384)))
                    .collect()
            }
            _ => (),
        }
        Ok(entries
            .into_iter()
            .map(|(name, description)| {
                let called = self.called.clone();
                let mode = self.mode;
                Entry {
                    name,
                    description,
                    usage: "Supply a code".into(),
                    validate: Box::new(|input| {
                        if input["code"] == 11 {
                            Ok(json!({"code":11}))
                        } else {
                            Err(GenerationFailed)
                        }
                    }),
                    execute: Box::new(move |input| {
                        assert_eq!(input, &json!({"code":11}));
                        called.fetch_add(1, Ordering::SeqCst);
                        match mode {
                            "overflow" => Ok(json!("z".repeat(16_384))),
                            "error" => Err(GenerationFailed),
                            _ => Ok(json!("found")),
                        }
                    }),
                }
            })
            .collect())
    }

    fn authorize(&self, caller: Caller<'_>, grant: Grant<'_>) -> bool {
        match grant {
            Grant::Discover(name) => !cases().denied.iter().any(|d| d == name),
            Grant::Invoke(name, value) => {
                assert!(name.starts_with("atlas."));
                assert_eq!(value, &json!({"code":11}));
                if let Some(store) = &self.cancel {
                    Runtime::new(|_: Turn<'_>| panic!(), store.clone())
                        .cancel(caller.scope, caller.session, caller.receipt)
                        .unwrap();
                }
                self.mode != "denied"
            }
        }
    }

    fn plan(&self, _: Caller<'_>, step: usize, _: usize) -> Result<Plan, GenerationFailed> {
        Ok(match (self.mode, step) {
            ("withdraw", 1) => Plan {
                namespaces: Some(vec!["guide".into()]),
                keep: None,
            },
            ("trim", 1) => Plan {
                namespaces: None,
                keep: Some(0),
            },
            ("unknown", _) => Plan {
                namespaces: Some(vec!["missing".into()]),
                keep: None,
            },
            _ => Plan::default(),
        })
    }
}

fn lookup() -> Decision {
    Decision::Search(json!({"query":"atlas.map"}))
}
fn invoke(name: &str) -> Decision {
    Decision::Call(json!({"name":name,"input":{"code":11,"untrusted":42}}))
}
fn done() -> Decision {
    Decision::Answer("done".into())
}
fn last<'a>(step: &'a Step<'_>) -> &'a Value {
    &step.observations.last().unwrap().result
}

#[test]
fn shared_searches_through_a_routed_model() {
    let source = cases();
    let model = CatalogAgent(move |step: Step<'_>| {
        if step.index > 0 {
            let (query, _, expected) = &source.queries[step.index - 1];
            let seen = last(&step);
            let actual = if let Some(hits) = seen["data"].as_array() {
                json!(hits.iter().map(|hit| &hit["name"]).collect::<Vec<_>>())
            } else {
                json!(seen["code"].as_str().unwrap_or("unavailable"))
            };
            assert_eq!(actual, *expected, "{query}");
        }
        let Some((query, limit, _)) = source.queries.get(step.index) else {
            return Ok(done());
        };
        let mut request = json!({"query":query});
        if let Some(limit) = limit {
            request["limit"] = limit.clone();
        }
        Ok(Decision::Search(request))
    });
    let measured = WindowedAgent::new(model, TokenWindow::new(500, 60, 2).unwrap(), |prompt| {
        assert_eq!(prompt.message, "lookup");
        Ok(100)
    });
    let routes: Box<dyn AgentProvider> = Box::new(measured);
    let agent = RoutedAgent::new([("native".into(), routes)], |_| Ok("native".into())).unwrap();
    let host = Runtime::new(agent, MemoryStore::default())
        .with_history_recap(HistoryRecap::new(1, 128).unwrap())
        .unwrap()
        .with_catalog(Binding::new(Registry::default()).limits(32, 32).unwrap())
        .unwrap();
    host.open(&owner(), "s").unwrap();
    assert_eq!(
        host.send(&owner(), "s", "lookup", "k").unwrap().status,
        Status::Completed
    );
}

struct Review;
impl InteractionPolicy for Review {
    fn request(&self, _: &InteractionContext<'_>) -> Result<Option<InputRequest>, Error> {
        Ok(Some(InputRequest {
            prompt: "Admit?".into(),
            kind: InputKind::Approval,
        }))
    }
    fn validate(&self, _: &InteractionContext<'_>, _: &Interaction, _: &Answer<'_>) -> bool {
        true
    }
}

fn replay<S: SessionStore>(connect: impl Fn() -> S) {
    let registry = Registry::default();
    let open = || {
        Runtime::new(
            CatalogAgent(|step: Step<'_>| {
                assert!(step.input.continuation.is_some());
                Ok(match step.index {
                    0 => invoke("atlas.map"),
                    1 => {
                        assert_eq!(last(&step)["ok"], false);
                        lookup()
                    }
                    2 => {
                        assert_eq!(last(&step)["ok"], true);
                        invoke("atlas.map")
                    }
                    3 => {
                        assert_eq!(last(&step)["data"], "found");
                        done()
                    }
                    _ => panic!(),
                })
            }),
            connect(),
        )
        .with_interactions("v1", 60_000, Review)
        .unwrap()
        .with_catalog(Binding::new(registry.clone()))
        .unwrap()
    };
    let first = open();
    first.open(&owner(), "s").unwrap();
    let reply = first.send(&owner(), "s", "look", "one").unwrap();
    assert_eq!(reply.status, Status::AwaitingInput);
    assert_eq!(registry.selected.load(Ordering::SeqCst), 0);
    let prompt = first.pending(&owner(), "s").unwrap().unwrap();
    drop(first);
    let result = open()
        .respond(&owner(), "s", &prompt.id, Answer::Option("approve"))
        .unwrap();
    assert_eq!(result.status, Status::Completed);
    assert_eq!(open().send(&owner(), "s", "look", "one").unwrap(), result);
    assert_eq!(registry.selected.load(Ordering::SeqCst), 1);
    assert_eq!(registry.called.load(Ordering::SeqCst), 1);
}

#[test]
fn select_after_approval() {
    let store = MemoryStore::default();
    replay(|| store.clone())
}

#[cfg(feature = "sqlite")]
#[test]
fn durable_replay() {
    let dir = tempfile::tempdir().unwrap();
    replay(|| ever_zero_agent::SqliteStore::open(dir.path().join("db")).unwrap())
}

#[test]
fn revoked_discovery_private_validation_and_bounded_effects() {
    for mode in [
        "withdraw",
        "trim",
        "denied",
        "invalid",
        "error",
        "overflow",
        "limit",
        "large_input",
        "oversize",
    ] {
        let registry = Registry {
            mode,
            ..Registry::default()
        };
        let model = CatalogAgent(move |step: Step<'_>| {
            let action = match (mode, step.index) {
                ("oversize", 0) => Decision::Search(json!({"query":"atlas","limit":50})),
                ("oversize", 1) => {
                    assert_eq!(last(&step)["data"].as_array().unwrap().len(), 13);
                    invoke("atlas.entry13")
                }
                (_, 0) => lookup(),
                ("trim", 1) => {
                    assert!(step.observations.is_empty());
                    invoke("atlas.map")
                }
                ("withdraw", 1) => Decision::Search(json!({"query":"guide"})),
                ("withdraw", 2) => invoke("atlas.map"),
                ("large_input", 1) => Decision::Call(
                    json!({"name":"atlas.map","input":{"code":11,"data":"a".repeat(8192)}}),
                ),
                ("invalid", 1) => Decision::Call(json!({"name":"atlas.map","input":{"code":10}})),
                (_, 1) => invoke("atlas.map"),
                _ => {
                    assert_eq!(
                        last(&step),
                        &json!({"ok":false,"error":"Tool unavailable"}),
                        "{mode}"
                    );
                    done()
                }
            };
            Ok(action)
        });
        let cap = if mode == "limit" { 1 } else { 12 };
        let host = Runtime::new(model, MemoryStore::default())
            .with_catalog(Binding::new(registry.clone()).limits(8, cap).unwrap())
            .unwrap();
        host.open(&owner(), "s").unwrap();
        assert_eq!(
            host.send(&owner(), "s", "lookup", "k").unwrap().status,
            Status::Completed
        );
        let executions = usize::from(matches!(mode, "overflow" | "error"));
        assert_eq!(registry.called.load(Ordering::SeqCst), executions, "{mode}");
    }
}

#[test]
fn cancellation_during_authorization_fences_execution_and_settlement() {
    let store = MemoryStore::default();
    let registry = Registry {
        cancel: Some(store.clone()),
        ..Registry::default()
    };
    let model = CatalogAgent(|step: Step<'_>| {
        Ok(match step.index {
            0 => lookup(),
            1 => invoke("atlas.map"),
            _ => panic!("worker lost the turn"),
        })
    });
    let host = Runtime::new(model, store)
        .with_catalog(Binding::new(registry.clone()))
        .unwrap();
    host.open(&owner(), "s").unwrap();
    assert_eq!(
        host.send(&owner(), "s", "lookup", "k"),
        Err(Error::Concurrent)
    );
    assert_eq!(
        host.send(&owner(), "s", "lookup", "k").unwrap().status,
        Status::Cancelled
    );
    assert_eq!(registry.called.load(Ordering::SeqCst), 0);
}

#[test]
fn invalid_selection_or_step_exhaustion_cannot_publish() {
    for mode in ["duplicate", "unknown", "exhausted"] {
        let registry = Registry {
            mode,
            ..Registry::default()
        };
        let model = CatalogAgent(move |_: Step<'_>| {
            assert_eq!(mode, "exhausted");
            Ok(lookup())
        });
        let host = Runtime::new(model, MemoryStore::default())
            .with_catalog(Binding::new(registry).limits(2, 2).unwrap())
            .unwrap();
        host.open(&owner(), "s").unwrap();
        assert_eq!(
            host.send(&owner(), "s", "look", "one").unwrap().status,
            Status::Failed
        );
    }
}

#[test]
fn require_unambiguous_admission_and_model_support() {
    let binding = || Binding::new(Registry::default());
    let host = || {
        Runtime::new(
            CatalogAgent(|_: Step<'_>| Ok(done())),
            MemoryStore::default(),
        )
    };
    assert!(matches!(binding().limits(0, 1), Err(Error::Invalid)));
    assert!(matches!(binding().limits(1, 65), Err(Error::Invalid)));
    assert!(matches!(
        host()
            .with_catalog(binding())
            .unwrap()
            .with_steering("v", |_| true),
        Err(Error::Rejected)
    ));
    assert!(matches!(
        host()
            .with_steering("v", |_| true)
            .unwrap()
            .with_catalog(binding()),
        Err(Error::Rejected)
    ));
    let entries: Vec<(String, Box<dyn AgentProvider>)> = vec![
        ("plain".into(), Box::new(|_: Turn<'_>| Ok("plain".into()))),
        (
            "rich".into(),
            Box::new(CatalogAgent(|_: Step<'_>| Ok(done()))),
        ),
    ];
    let routed = RoutedAgent::new(entries, |_| Ok("rich".into())).unwrap();
    assert!(matches!(
        Runtime::new(routed, MemoryStore::default()).with_catalog(binding()),
        Err(Error::Rejected)
    ));
}

/// The cached inventory supplies names only. Both authorization checks still run.
#[cfg(feature = "sqlite")]
#[test]
fn refreshes_callbacks_and_revokes_grants_without_an_inventory_read() {
    use ever_zero_agent::{
        records::SqliteRecords,
        selection::{Lifetime, SelectionCache, SelectionKey},
    };
    use rusqlite::Connection;
    struct Current {
        selected: Arc<AtomicUsize>,
        fetched: Arc<AtomicUsize>,
        called: Arc<AtomicUsize>,
        cache: SelectionCache<SqliteRecords>,
    }
    impl Policy for Current {
        fn select(&self, caller: Caller<'_>) -> Result<Vec<Entry>, GenerationFailed> {
            let turn = self.selected.fetch_add(1, Ordering::SeqCst) + 1;
            let called = self.called.clone();
            let entries = vec![
                Entry {
                    name: "atlas.map".into(),
                    description: "map".into(),
                    usage: "Supply a code".into(),
                    validate: Box::new(|_| Ok(json!({"code":11}))),
                    execute: Box::new(move |_| {
                        called.fetch_add(1, Ordering::SeqCst);
                        Ok(json!(turn))
                    }),
                },
                Entry {
                    name: "atlas.mapping".into(),
                    description: "map".into(),
                    usage: "Other".into(),
                    validate: Box::new(|_| panic!("excluded")),
                    execute: Box::new(|_| panic!("excluded")),
                },
            ];
            self.cache.catalog(
                caller,
                SelectionKey {
                    name: "desk",
                    revision: "1",
                    lifetime: Lifetime::Session,
                },
                entries,
                |_| {
                    self.fetched.fetch_add(1, Ordering::SeqCst);
                    Ok(vec!["atlas.map".into()])
                },
            )
        }
        fn authorize(&self, _: Caller<'_>, grant: Grant<'_>) -> bool {
            let turn = self.selected.load(Ordering::SeqCst);
            match grant {
                Grant::Discover(_) => turn != 4,
                Grant::Invoke(_, input) => {
                    assert_eq!(input, &json!({"code":11}));
                    turn <= 2
                }
            }
        }
    }
    let selected = Arc::new(AtomicUsize::new(0));
    let fetched = Arc::new(AtomicUsize::new(0));
    let called = Arc::new(AtomicUsize::new(0));
    let policy = Current {
        selected: selected.clone(),
        fetched: fetched.clone(),
        called: called.clone(),
        cache: SelectionCache::new(
            SqliteRecords::new(Connection::open_in_memory().unwrap(), "inputs").unwrap(),
            "blue",
        )
        .unwrap(),
    };
    let agent = CatalogAgent(move |step: Step<'_>| {
        let turn = selected.load(Ordering::SeqCst);
        Ok(match step.index {
            0 => lookup(),
            1 => {
                let hits = last(&step)["data"].as_array().unwrap();
                assert_eq!(hits.len(), usize::from(turn != 4));
                invoke("atlas.map")
            }
            2 => {
                assert_eq!(last(&step)["ok"], turn <= 2);
                if turn <= 2 {
                    assert_eq!(last(&step)["data"], turn);
                }
                done()
            }
            _ => panic!(),
        })
    });
    let runtime = Runtime::new(agent, MemoryStore::default())
        .with_catalog(Binding::new(policy))
        .unwrap();
    runtime.open(&owner(), "s").unwrap();
    for key in ["a", "b", "c", "d"] {
        assert_eq!(
            runtime.send(&owner(), "s", "lookup", key).unwrap().status,
            Status::Completed
        );
    }
    assert_eq!(fetched.load(Ordering::SeqCst), 1);
    assert_eq!(called.load(Ordering::SeqCst), 2);
}
