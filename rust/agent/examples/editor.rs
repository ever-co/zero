//! Private ACP demo, for an owner-only local pipe and a disposable SQLite file.
//! Use an authenticated principal and a live permission source in an application.
use ever_zero_agent::{Runtime, Scope, SqliteStore, Turn, editor::Editor};
use std::io;

fn main() -> io::Result<()> {
    let path = std::env::args_os()
        .nth(1)
        .ok_or_else(|| io::Error::other("Expected a demo database path"))?;
    let root = std::env::current_dir()?;
    let workspace = root
        .to_str()
        .ok_or_else(|| io::Error::other("Invalid workspace"))?;
    let store =
        SqliteStore::open_shared(path).map_err(|_| io::Error::other("Demo store unavailable"))?;
    let scope = Scope::new("desk", "north", "reader").expect("fixed demo identity");
    let runtime = Runtime::new(
        |turn: Turn<'_>| Ok(format!("Previous questions: {}.", turn.history.len())),
        store,
    )
    .with_lifetime(600_000)
    .expect("fixed demo lifetime");
    Editor {
        runtime: &runtime,
        scope: &scope,
        workspace,
        authorize: &|_, _| true,
    }
    .serve(io::stdin().lock(), io::stdout())
}
