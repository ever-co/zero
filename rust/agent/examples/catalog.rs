//! Run with cargo run --locked --features catalog --example catalog
use ever_zero_agent::{
    GenerationFailed, MemoryStore, Runtime, Scope,
    catalog::{Binding, Caller, CatalogAgent, Decision, Entry, Grant, Policy, Step},
};
use serde_json::json;

struct Library;
impl Policy for Library {
    fn select(&self, _: Caller<'_>) -> Result<Vec<Entry>, GenerationFailed> {
        Ok(vec![Entry {
            name: "desk.hours".into(),
            description: "Reading room hours".into(),
            usage: r#"{"room":"east"}"#.into(),
            validate: Box::new(|input| {
                if input == &json!({"room":"east"}) {
                    Ok(input.clone())
                } else {
                    Err(GenerationFailed)
                }
            }),
            execute: Box::new(|_| Ok(json!({"opens":"09:00","closes":"18:00"}))),
        }])
    }

    fn authorize(&self, caller: Caller<'_>, grant: Grant<'_>) -> bool {
        caller.scope.application() == "library"
            && caller.scope.tenant() == "north"
            && caller.scope.principal() == "reader"
            && match grant {
                Grant::Discover(name) => name == "desk.hours",
                Grant::Invoke(name, input) => name == "desk.hours" && input["room"] == "east",
            }
    }
}

// A deterministic local model. Bind the same decisions to an inference adapter at the edge.
fn model(step: Step<'_>) -> Result<Decision, GenerationFailed> {
    let Some(last) = step.observations.last() else {
        return Ok(Decision::Search(json!({"query":"hours","limit":1})));
    };
    let data = &last.result["data"];
    if last.operation == "catalog_search" && data[0]["name"] == "desk.hours" {
        return Ok(Decision::Call(
            json!({"name":"desk.hours","input":{"room":"east"}}),
        ));
    }
    if let (Some(start), Some(end)) = (data["opens"].as_str(), data["closes"].as_str()) {
        return Ok(Decision::Answer(format!(
            "East room hours are {start} to {end}."
        )));
    }
    Ok(Decision::Answer("No hours available.".into()))
}

fn main() -> Result<(), ever_zero_agent::Error> {
    let runtime = Runtime::new(CatalogAgent(model), MemoryStore::default())
        .with_catalog(Binding::new(Library).limits(3, 2)?)?;
    for (actor, expected) in [
        ("reader", "East room hours are 09:00 to 18:00."),
        ("guest", "No hours available."),
    ] {
        let caller = Scope::new("library", "north", actor)?;
        runtime.open(&caller, "desk")?;
        let ask = || runtime.send(&caller, "desk", "What are the east room hours?", "q");
        let answer = ask()?;
        assert_eq!(answer.text.as_deref(), Some(expected));
        assert_eq!(ask()?, answer);
        println!("{actor} received {expected}");
    }
    Ok(())
}
