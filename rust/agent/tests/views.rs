//! FR-009..011. Selectors are immutable and hold no store or provider handles.
use ever_zero_agent::{
    AgentProvider, Answer, ConversationPhase, ConversationView, Error, GenerationFailed, InputKind,
    InputRequest, Interaction, InteractionContext, InteractionPolicy, MemoryStore, ProgressStatus,
    Runtime, Scope, SessionStore, Turn,
};
use serde::Deserialize;

#[derive(Deserialize)]
struct Example {
    message: String,
    answer: String,
    preview: String,
    prompt: String,
    steps: Vec<(String, String, usize, usize)>,
}

struct Gate;
impl InteractionPolicy for Gate {
    fn request(&self, ctx: &InteractionContext<'_>) -> Result<Option<InputRequest>, Error> {
        Ok(Some(InputRequest {
            prompt: ctx.message.into(),
            kind: if ctx.message == "private" {
                InputKind::SignIn {
                    connection: "private".into(),
                }
            } else {
                InputKind::Question { choices: vec![] }
            },
        }))
    }
    fn validate(&self, _: &InteractionContext<'_>, _: &Interaction, _: &Answer<'_>) -> bool {
        true
    }
}

struct Write<F>(F);
impl<F: Fn(&str) + Send + Sync> AgentProvider for Write<F> {
    fn generate(&self, _: Turn<'_>) -> Result<String, GenerationFailed> {
        panic!("unexpected send")
    }
    fn generate_with_progress(
        &self,
        turn: Turn<'_>,
        preview: &mut dyn FnMut(&str) -> Result<(), GenerationFailed>,
    ) -> Result<String, GenerationFailed> {
        let f = fixture();
        preview(&f.preview)?;
        (self.0)(turn.receipt);
        Ok(f.answer)
    }
}

fn fixture() -> Example {
    serde_json::from_str(include_str!(
        "../../../docs/specs/059-agent-operations/views-v1.json"
    ))
    .unwrap()
}

fn run<S: SessionStore>(open: impl Fn() -> S + Send + Sync) {
    let f = fixture();
    let owner = Scope::new("desk", "org", "reader").unwrap();
    let reader = || Runtime::new(|_: Turn<'_>| Err(GenerationFailed), open());
    let check = |view: &ConversationView, index: usize| {
        let (step, phase, turns, failures) = &f.steps[index];
        assert_eq!(view.turns().len(), *turns, "{step}");
        assert_eq!(view.failures().count(), *failures, "{step}");
        let actual = match view.phase() {
            ConversationPhase::Running => "running",
            ConversationPhase::AwaitingInput => "awaiting-input",
            ConversationPhase::Idle => "idle",
        };
        assert_eq!(actual, phase, "{step}");
        assert_eq!(
            view.latest_answer().and_then(|t| t.text.as_ref()),
            (2..6).contains(&index).then_some(&f.answer)
        );
        assert_eq!(
            view.next_prompt().map(|p| &p.prompt),
            (index == 4).then_some(&f.prompt)
        );
    };
    reader().open(&owner, "s").unwrap();
    let empty = reader().view(&owner, "s").unwrap();
    check(&empty, 0);
    let agent = Write(|receipt: &str| {
        let snapshot = reader().view(&owner, "s").unwrap();
        check(&snapshot, 1);
        let turn = snapshot.by_receipt(receipt).unwrap();
        assert_eq!(turn.preview.as_ref(), Some(&f.preview));
        assert!(turn.text.is_none());
        assert_eq!(
            reader()
                .operation_view(&owner, "s", "a")
                .unwrap()
                .unwrap()
                .preview,
            turn.preview
        );
    });
    let receipt = Runtime::new(agent, open())
        .send(&owner, "s", &f.message, "a")
        .unwrap()
        .receipt;
    let answered = reader().view(&owner, "s").unwrap();
    check(&answered, 2);
    assert!(answered.by_receipt(&receipt).unwrap().preview.is_none());
    reader().send(&owner, "s", "fail", "b").unwrap();
    check(&reader().view(&owner, "s").unwrap(), 3);
    let gated = reader().with_interactions("policy", 60000, Gate).unwrap();
    gated.send(&owner, "s", &f.prompt, "c").unwrap();
    let waiting = gated.view(&owner, "s").unwrap();
    check(&waiting, 4);
    assert!(reader().view(&owner, "s").unwrap().next_prompt().is_none());
    let prompt = waiting.next_prompt().unwrap();
    assert!(prompt.allow_freeform);
    gated.withdraw(&owner, "s", &prompt.id).unwrap();
    check(&gated.view(&owner, "s").unwrap(), 5);
    assert_eq!(
        gated
            .operation_view(&owner, "s", "c")
            .unwrap()
            .unwrap()
            .status,
        ProgressStatus::Cancelled
    );
    gated.clear(&owner, "s").unwrap();
    check(&gated.view(&owner, "s").unwrap(), 6);
    check(&empty, 0);
    check(&answered, 2);
    check(&waiting, 4);
    assert!(gated.operation_view(&owner, "s", "a").unwrap().is_none());
    assert!(
        gated
            .view(&Scope::new("desk", "org", "other").unwrap(), "s")
            .is_err()
    );
    gated.send(&owner, "s", "private", "d").unwrap();
    let sign_in = gated.view(&owner, "s").unwrap();
    let encoded = serde_json::to_string(sign_in.next_prompt().unwrap()).unwrap();
    assert!(!encoded.contains("private"));
    assert!(encoded.contains("sign-in"));
}

#[test]
fn memory() {
    let store = MemoryStore::default();
    run(|| store.clone());
}

#[cfg(feature = "sqlite")]
#[test]
fn sqlite() {
    let dir = tempfile::tempdir().unwrap();
    run(|| ever_zero_agent::SqliteStore::open(dir.path().join("view.db")).unwrap());
}
