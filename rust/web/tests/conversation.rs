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

#[test]
fn uploads_check_permission_and_content_before_replay() {
    use ever_zero_agent::{FileInput, GenerationFailed};
    use ever_zero_web::uploads::{ConversationForm, FormProof};
    struct Notes;
    impl AgentProvider for Notes {
        fn accepts_files(&self) -> bool {
            true
        }
        fn generate(&self, turn: Turn<'_>) -> Result<String, GenerationFailed> {
            assert_eq!(turn.files[0].text, "Cedar");
            Ok("Read".into())
        }
    }

    let host = Runtime::new(Notes, MemoryStore::default());
    host.open(&actor(), "thread").unwrap();
    let mut form = ConversationForm {
        message: "Reading?",
        files: vec![FileInput {
            filename: "note.txt",
            media_type: "text/plain",
            data: b"Cedar",
        }],
        proof: Some(FormProof {
            csrf: "verified",
            key: "operation",
        }),
    };
    let mut credentials = auth(Send);
    assert_eq!(
        ConversationAction::submit_form(
            &credentials,
            &host,
            &actor(),
            "thread",
            &form,
            |_| panic!()
        ),
        Err(403)
    );
    credentials.identity.as_mut().unwrap().grants = &["ask", "ask.upload"];
    let send = |input: &ConversationForm<'_>, allowed| {
        ConversationAction::submit_form(&credentials, &host, &actor(), "thread", input, |_| allowed)
    };
    assert_eq!(send(&form, false), Err(403));
    assert!(host.inspect(&actor(), "thread").unwrap().turns.is_empty());
    assert_eq!(send(&form, true).unwrap()["text"], "Read");
    assert_eq!(send(&form, false), Err(403));
    assert_eq!(send(&form, true).unwrap()["text"], "Read");
    form.files[0].data = b"Maple";
    assert_eq!(send(&form, true), Err(409));
    form.files.clear();
    assert_eq!(send(&form, true), Err(409));
    form.proof.as_mut().unwrap().key = "different";
    assert_eq!(send(&form, true), Err(400));
    assert_eq!(host.inspect(&actor(), "thread").unwrap().turns.len(), 1);
}

#[test]
fn only_the_opening_operation_controls_a_revisable_turn() {
    let entered = Barrier::new(2);
    let release = Barrier::new(2);
    let mut credentials = auth(Steer);
    credentials.idempotency_key = Some("edit");
    credentials.identity.as_mut().unwrap().grants = &["ask.steer"];
    let host = Runtime::new(
        |turn: Turn<'_>| {
            if turn.message == "books" {
                entered.wait();
                release.wait();
                return Ok("old".into());
            }
            assert_eq!(turn.message, "books\nfiction");
            Ok("new".into())
        },
        MemoryStore::default(),
    )
    .with_steering("v1", |ctx| !ctx.message.contains("deny"))
    .unwrap();
    host.open(&actor(), "thread").unwrap();
    let amend = |auth: &ActionAuthorization<'_>, body: Value| {
        Steer.execute(
            auth,
            &host,
            &actor(),
            "thread",
            &serde_json::to_vec(&body).unwrap(),
        )
    };
    let body = || json!({"operation":"operation","message":"fiction"});
    std::thread::scope(|scope| {
        let start = scope.spawn(|| call(Send, &host, json!({"message":"books"})));
        entered.wait();
        let initial = call(View, &host, lookup());
        let forbidden = amend(&auth(Steer), body());
        let denied = amend(
            &credentials,
            json!({"operation":"operation","message":"deny"}),
        );
        let unknown = amend(
            &credentials,
            json!({"operation":"other","message":"fiction"}),
        );
        let extra = amend(
            &credentials,
            json!({"operation":"operation","message":"fiction","turnId":"x"}),
        );
        let changed = amend(&credentials, body());
        let replay = amend(&credentials, body());
        let edit = json!({"operation":"edit"});
        let read_edit = call(View, &host, edit.clone());
        let cancel_edit = call(Cancel, &host, edit);
        let conflict = amend(
            &credentials,
            json!({"operation":"operation","message":"changed"}),
        );
        release.wait();
        assert_eq!(
            initial,
            Ok(json!({"status":"running","canCancel":true,"canSteer":true}))
        );
        assert_eq!(forbidden, Err(403));
        assert_eq!(denied, Err(403));
        assert_eq!(unknown, Err(409));
        assert_eq!(extra, Err(422));
        assert_eq!(changed, initial);
        assert_eq!(replay, initial);
        assert_eq!(read_edit, Ok(json!({"status":"missing"})));
        assert_eq!(cancel_edit, Err(409));
        assert_eq!(conflict, Err(409));
        let answer = json!({"status":"completed","text":"new"});
        assert_eq!(start.join().unwrap(), Ok(answer.clone()));
        assert_eq!(call(View, &host, lookup()), Ok(answer.clone()));
        assert_eq!(amend(&credentials, body()), Ok(answer));
        credentials.idempotency_key = Some("new-edit");
        assert_eq!(amend(&credentials, body()), Err(409));
        assert_eq!(host.inspect(&actor(), "thread").unwrap().turns.len(), 1);
    });
}

#[test]
fn view_requires_one_storage_revision() {
    use ever_zero_agent::{SessionRecord, SessionStore};
    use std::sync::atomic::{AtomicUsize, Ordering};
    struct Counted<'a>(&'a AtomicUsize, MemoryStore);
    impl SessionStore for Counted<'_> {
        fn load(&self, key: &[u8; 32]) -> Result<Option<SessionRecord>, Error> {
            self.0.fetch_add(1, Ordering::SeqCst);
            self.1.load(key)
        }
        fn compare_and_set(
            &self,
            key: &[u8; 32],
            expected: u64,
            next: &SessionRecord,
        ) -> Result<bool, Error> {
            self.1.compare_and_set(key, expected, next)
        }
    }
    let loads = AtomicUsize::new(0);
    let host = Runtime::new(
        |_: Turn<'_>| Ok("done".into()),
        Counted(&loads, MemoryStore::default()),
    );
    host.open(&actor(), "thread").unwrap();
    host.send(&actor(), "thread", "private question", "operation")
        .unwrap();
    loads.store(0, Ordering::SeqCst);
    let visible = View
        .execute(
            &auth(View),
            &host,
            &actor(),
            "thread",
            &serde_json::to_vec(&lookup()).unwrap(),
        )
        .unwrap();
    assert_eq!(visible, json!({"status":"completed","text":"done"}));
    assert_eq!(loads.load(Ordering::SeqCst), 1);
}

#[cfg(feature = "progress-card")]
#[test]
fn card_belongs_to_the_original_operation_and_requires_separate_grants() {
    use ever_zero_agent::{
        data::{Access, SessionData, Target},
        records::MemoryRecords,
    };
    use ever_zero_web::conversation::ProgressCard;
    use std::cell::Cell;

    let host = Runtime::new(|_: Turn<'_>| Ok("private".into()), MemoryStore::default());
    let owner = actor();
    host.open(&owner, "thread").unwrap();
    let first = host.send(&owner, "thread", "Review", "operation").unwrap();
    host.send(&owner, "thread", "Different", "next").unwrap();
    let mut records = MemoryRecords::default();
    let target = Target {
        scope: &owner,
        session: "thread",
        turn: Some(&first.receipt),
        kind: "report",
    };
    let publish = |records: &mut MemoryRecords, key, n| {
        let mut feed = SessionData::bind(&host, target, records, &|_, _| true, &|_| true).unwrap();
        feed.emit(
            key,
            Some("index"),
            None,
            json!({"label":"Reading","completed":n,"total":2,"secret":"omit"}),
        )
        .unwrap();
    };
    publish(&mut records, "a", 1u32);
    let allowed = Cell::new(true);
    let mut grant = auth(View);
    grant.action = "ask.card";
    grant.identity.as_mut().unwrap().grants = &["ask.card"];
    let read = |records: &mut MemoryRecords, auth: &ActionAuthorization<'_>, body: Value| {
        ProgressCard {
            scope: &owner,
            session: "thread",
            kind: "report",
            id: "index",
            records,
            authorize: &|_, action| allowed.get() && action == Access::Read,
            validate: &|_| true,
        }
        .read(auth, &host, &serde_json::to_vec(&body).unwrap())
    };
    let expected = |n: u32| json!({"status":"available","label":"Reading","completed":n,"total":2});
    assert_eq!(read(&mut records, &grant, lookup()), Ok(expected(1)));
    assert_eq!(read(&mut records, &auth(View), lookup()), Err(403));
    assert_eq!(
        read(&mut records, &grant, json!({"operation":"next"})),
        Ok(json!({"status":"missing"}))
    );
    for body in [
        json!({"operation":"operation","id":"other"}),
        json!(["operation"]),
        json!({"operation":"!"}),
    ] {
        assert_eq!(read(&mut records, &grant, body), Err(422));
    }
    publish(&mut records, "b", 2);
    assert_eq!(read(&mut records, &grant, lookup()), Ok(expected(2)));
    allowed.set(false);
    assert_eq!(read(&mut records, &grant, lookup()), Err(403));
    allowed.set(true);
    grant.identity.as_mut().unwrap().principal_id = "another";
    assert_eq!(read(&mut records, &grant, lookup()), Err(403));
    grant.identity.as_mut().unwrap().principal_id = "reader";
    host.clear(&owner, "thread").unwrap();
    assert_eq!(
        read(&mut records, &grant, lookup()),
        Ok(json!({"status":"missing"}))
    );
}
