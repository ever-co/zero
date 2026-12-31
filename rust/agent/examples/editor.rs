//! Private ACP demo, for an owner-only local pipe and a disposable SQLite file.
//! Use an authenticated principal and a live permission source in an application.
use ever_zero_agent::{
    Answer, Choice, Error, InputKind, InputRequest, Interaction, InteractionContext,
    InteractionPolicy, Runtime, Scope, SqliteStore, Turn,
    editor::{Editor, Phase},
};
use std::io;

struct Desk;
impl InteractionPolicy for Desk {
    fn request(&self, ctx: &InteractionContext<'_>) -> Result<Option<InputRequest>, Error> {
        let (prompt, kind) = match ctx.message {
            "review" => ("Review the index?", InputKind::Approval),
            "revoke" => ("Withdraw permission?", InputKind::Approval),
            "choose" => (
                "Which shelf?",
                InputKind::Question {
                    choices: ["East", "West"]
                        .into_iter()
                        .map(|label| Choice {
                            id: format!("private-{label}"),
                            label: label.to_owned(),
                        })
                        .collect(),
                },
            ),
            "write" => ("Book title?", InputKind::Question { choices: vec![] }),
            "budget" => ("Raise budget?", InputKind::Budget { max_tokens: 10 }),
            "account" => (
                "Sign in",
                InputKind::SignIn {
                    connection: "library".into(),
                },
            ),
            _ => return Ok(None),
        };
        Ok(Some(InputRequest {
            prompt: prompt.into(),
            kind,
        }))
    }

    fn validate(&self, _: &InteractionContext<'_>, _: &Interaction, answer: &Answer<'_>) -> bool {
        matches!(
            answer,
            Answer::Option("approve" | "private-East" | "private-West") | Answer::Text("Atlas")
        )
    }
}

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
        |turn: Turn<'_>| {
            if let Some(continuation) = turn.continuation {
                Ok(continuation
                    .answer
                    .clone()
                    .unwrap_or_else(|| "Approved".into()))
            } else {
                Ok(format!("Previous questions: {}.", turn.history.len()))
            }
        },
        store,
    )
    .with_lifetime(600_000)
    .expect("fixed demo lifetime");
    let interactive = std::env::args_os()
        .nth(2)
        .is_some_and(|v| v == "--input-demo");
    let runtime = if interactive {
        runtime
            .with_interactions("library-v1", 90_000, Desk)
            .expect("fixed demo input")
    } else {
        runtime
    };
    let editor = Editor {
        runtime: &runtime,
        scope: &scope,
        workspace,
        authorize: &|_, _| true,
    };
    if interactive {
        editor.serve_with_input(
            io::stdin().lock(),
            io::stdout(),
            &|_, phase, item| match item.request.prompt.as_str() {
                "Review the index?" | "Which shelf?" | "Book title?" => true,
                "Withdraw permission?" => phase == Phase::Display,
                _ => false,
            },
        )
    } else {
        editor.serve(io::stdin().lock(), io::stdout())
    }
}
