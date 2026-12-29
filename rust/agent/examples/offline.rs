//! Run with cargo run --locked --example offline.
use ever_zero_agent::{Error, ExtractiveAgent, MemoryStore, Runtime, Scope};

fn main() -> Result<(), Error> {
    let provider = ExtractiveAgent::new([
        "The reading room opens at nine. The café closes at six.",
        "Library cards are available from reception.",
    ]);
    let runtime = Runtime::new(provider, MemoryStore::default());
    let owner = Scope::new("library", "central", "member-7")?;
    runtime.open(&owner, "visit")?;
    let question = "When does the reading room open?";
    let reply = runtime.send(&owner, "visit", question, "delivery-1")?;
    let saved = runtime.recover(&owner, "visit", &reply.receipt)?;
    assert_eq!(saved.as_ref(), Some(&reply));
    assert_eq!(
        runtime.send(&owner, "visit", question, "delivery-1")?,
        reply
    );
    println!("{question}");
    println!("{}", reply.text.as_deref().unwrap_or("No answer"));
    runtime.close(&owner, "visit")
}
