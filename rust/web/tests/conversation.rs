//! 067 FR-006. Private controls never grant access to the latest turn by default.
#![cfg(feature = "conversation")]
use ever_zero_agent::{
    AgentProvider, Answer, Error, InputKind, InputRequest, Interaction, InteractionContext,
    InteractionPolicy, MemoryStore, Runtime, Scope, Turn,
};
use ever_zero_web::{
    actions::{ActionAuthorization, ActionIdentity},
    conversation::ConversationAction::{self, *},
};
use serde_json::{Value, json};
use std::sync::Barrier;

fn auth(action: ConversationAction) -> ActionAuthorization<'static> {
    ActionAuthorization {
        method: "POST",
        expected_origin: "https://site.test",
        origin: Some("https://site.test"),
        action: action.grant(),
        identity: Some(ActionIdentity {
            tenant_id: "org",
            principal_id: "reader",
            grants: &["ask", "ask.view", "ask.cancel", "ask.respond"],
        }),
        csrf_verified: true,
        idempotency_key: Some("operation"),
    }
}
fn actor() -> Scope {
    Scope::new("desk", "org", "reader").unwrap()
}
fn call<P: AgentProvider>(
    action: ConversationAction,
    host: &Runtime<P, MemoryStore>,
    body: Value,
) -> Result<Value, u16> {
    action.execute(
        &auth(action),
        host,
        &actor(),
        "thread",
        &serde_json::to_vec(&body).unwrap(),
    )
}
fn lookup() -> Value {
    json!({"operation":"operation"})
}

#[test]
fn denial_is_checked_before_receipt_lookup_and_after_clear() {
    let host = Runtime::new(
        |_: Turn<'_>| Ok("private answer".to_owned()),
        MemoryStore::default(),
    );
    let owner = actor();
    host.open(&owner, "thread").unwrap();
    let op = json!({"message":"private question"});
    let view = call(Send, &host, op.clone()).unwrap();
    assert_eq!(view, json!({"status":"completed","text":"private answer"}));
    assert_eq!(call(Send, &host, op).unwrap(), view);
    assert_eq!(call(View, &host, lookup()).unwrap(), view);
    let bytes = serde_json::to_vec(&lookup()).unwrap();
    let other = Scope::new("desk", "org", "other").unwrap();
    assert_eq!(
        View.execute(&auth(View), &host, &other, "thread", &bytes),
        Err(403)
    );
    assert_eq!(
        Cancel.execute(&auth(View), &host, &owner, "thread", &bytes),
        Err(403)
    );
    let mut stale = auth(View);
    stale.csrf_verified = false;
    assert_eq!(
        View.execute(&stale, &host, &owner, "thread", &bytes),
        Err(403)
    );
    let mut no_grant = auth(View);
    no_grant.identity.as_mut().unwrap().grants = &["ask"];
    assert_eq!(
        View.execute(&no_grant, &host, &owner, "thread", &bytes),
        Err(403)
    );
    assert_eq!(
        call(
            View,
            &host,
            json!({"operation":"operation","session":"other"})
        ),
        Err(422)
    );
    assert_eq!(call(View, &host, json!({"operation":"bad key"})), Err(422));
    assert_eq!(call(Cancel, &host, lookup()), Err(409));
    assert_eq!(host.inspect(&owner, "thread").unwrap().cursor, 1);
    host.clear(&owner, "thread").unwrap();
    assert_eq!(
        call(View, &host, lookup()).unwrap(),
        json!({"status":"missing"})
    );
}

#[test]
fn stop_the_running_delivery_and_fence_a_late_writer() {
    let entered = Barrier::new(2);
    let release = Barrier::new(2);
    let host = Runtime::new(
        |_: Turn<'_>| {
            entered.wait();
            release.wait();
            Ok("late answer".to_owned())
        },
        MemoryStore::default(),
    );
    host.open(&actor(), "thread").unwrap();
    std::thread::scope(|scope| {
        let worker = scope.spawn(|| call(Send, &host, json!({"message":"slow"})));
        entered.wait();
        let running = call(View, &host, lookup());
        let missing = call(Cancel, &host, json!({"operation":"other"}));
        let stopped = call(Cancel, &host, lookup());
        release.wait();
        let _ = worker.join().unwrap();
        assert_eq!(
            running.unwrap(),
            json!({"status":"running","canCancel":true})
        );
        assert_eq!(missing, Err(409));
        assert_eq!(stopped.unwrap(), json!({"status":"cancelled"}));
    });
    assert_eq!(
        call(View, &host, lookup()).unwrap(),
        json!({"status":"cancelled"})
    );
}

struct Gate;
impl InteractionPolicy for Gate {
    fn request(&self, _: &InteractionContext<'_>) -> Result<Option<InputRequest>, Error> {
        Ok(Some(InputRequest {
            prompt: "internal sign-in URL".into(),
            kind: InputKind::SignIn {
                connection: "account".into(),
            },
        }))
    }
    fn validate(&self, _: &InteractionContext<'_>, _: &Interaction, _: &Answer<'_>) -> bool {
        true
    }
}
#[test]
fn input_cannot_redirect_a_prompt_or_replace_account_verification() {
    let host = Runtime::new(
        |_: Turn<'_>| panic!("must not generate"),
        MemoryStore::default(),
    )
    .with_interactions("sign-in", 30000, Gate)
    .unwrap();
    host.open(&actor(), "thread").unwrap();
    let result = call(Send, &host, json!({"message":"first"})).unwrap();
    assert_eq!(result["status"], "awaiting-input");
    assert!(!result.to_string().contains("account"));
    assert!(!result.to_string().contains("internal"));
    let id = &result["prompts"][0]["id"];
    assert!(id.is_string());
    let input = |op: &str| json!({"operation":op,"interactionId":id,"optionId":"continue"});
    assert_eq!(call(Respond, &host, input("other")), Err(409));
    assert_eq!(call(Respond, &host, input("operation")), Err(403));
    assert_eq!(call(Cancel, &host, lookup()), Err(409));
    assert_eq!(
        call(
            Respond,
            &host,
            json!({"operation":"operation","interactionId":id,
        "text":"yes","optionId":"deny"})
        ),
        Err(422)
    );
    let deny = json!({"operation":"operation","interactionId":id,"optionId":"deny"});
    assert_eq!(
        call(Respond, &host, deny.clone()).unwrap(),
        json!({"status":"cancelled"})
    );
    assert_eq!(call(Respond, &host, deny), Err(409));
}
