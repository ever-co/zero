//! 062 FR-010. Check the same admission cases and keep bodies out of later input.
use ever_zero_agent::{
    AgentProvider, Answer, Error, FileInput, GenerationFailed, InputKind, InputRequest,
    Interaction, InteractionContext, InteractionPolicy, MemoryStore, Runtime, Scope, SessionStore,
    Status, Turn,
};
use serde::Deserialize;

#[derive(Debug, Deserialize)]
struct Case {
    name: String,
    #[serde(rename = "type")]
    media: String,
    count: usize,
    size: usize,
    sample: String,
    allow: bool,
}

struct Reader;
impl AgentProvider for Reader {
    fn accepts_files(&self) -> bool {
        true
    }
    fn generate(&self, turn: Turn<'_>) -> Result<String, GenerationFailed> {
        if turn.message == "evidence" {
            assert_eq!(turn.files.len(), 1);
            assert_eq!(turn.files[0].text, "private evidence");
        } else if turn.message == "again" {
            assert!(turn.files.is_empty());
            assert!(!format!("{:?}", turn.history).contains("private evidence"));
        } else {
            assert!(!turn.files.is_empty());
        }
        Ok("done".into())
    }
}

fn owner() -> Scope {
    Scope::new("desk", "org", "owner").unwrap()
}

#[test]
fn shared_admission() {
    let cases: Vec<Case> = serde_json::from_str(include_str!(
        "../../../docs/specs/062-rust-agent/attachments-v1.json"
    ))
    .unwrap();
    let user = owner();
    for case in cases {
        let runtime = Runtime::new(Reader, MemoryStore::default());
        runtime.open(&user, "s").unwrap();
        let data = vec![
            match case.sample.as_str() {
                "utf8" => 255,
                "nul" => 0,
                _ => 65,
            };
            case.size
        ];
        let names: Vec<_> = (0..case.count)
            .map(|i| {
                if case.sample == "collision" {
                    return if i == 0 {
                        "doc.txt".to_owned()
                    } else {
                        "DOC.txt".to_owned()
                    };
                }
                if case.count > 1 {
                    case.name.replace('N', &i.to_string())
                } else {
                    case.name.clone()
                }
            })
            .collect();
        let files: Vec<_> = names
            .iter()
            .map(|name| FileInput {
                filename: name,
                media_type: &case.media,
                data: &data,
            })
            .collect();
        let outcome = runtime.send_files(&user, "s", "read", "once", &files, |_| true);
        if case.allow {
            assert_eq!(outcome.unwrap().status, Status::Completed);
        } else {
            assert_eq!(outcome, Err(Error::Invalid), "{case:?}");
        }
        assert_eq!(
            runtime.inspect(&user, "s").unwrap().cursor,
            usize::from(case.allow)
        );
    }
}

struct Review;
impl InteractionPolicy for Review {
    fn request(&self, ctx: &InteractionContext<'_>) -> Result<Option<InputRequest>, Error> {
        if ctx.files.is_empty() {
            return Ok(None);
        }
        assert_eq!(ctx.files[0].filename, "note.md");
        Ok(Some(InputRequest {
            prompt: "Read?".into(),
            kind: InputKind::Approval,
        }))
    }
    fn validate(&self, ctx: &InteractionContext<'_>, _: &Interaction, _: &Answer<'_>) -> bool {
        ctx.files.len() == 1
    }
}

fn replay<S: SessionStore>(open: impl Fn() -> S) {
    let user = owner();
    let host = || {
        Runtime::new(Reader, open())
            .with_interactions("v1", 60000, Review)
            .unwrap()
    };
    let one = host();
    one.open(&user, "s").unwrap();
    let file = FileInput {
        filename: "note.md",
        media_type: "text/markdown",
        data: b"private evidence",
    };
    let paused = one
        .send_files(&user, "s", "evidence", "k", &[file], |_| true)
        .unwrap();
    assert_eq!(paused.status, Status::AwaitingInput);
    let id = one.pending(&user, "s").unwrap().unwrap().id;
    drop(one);
    let two = host();
    assert_eq!(two.files(&user, "s", &paused.receipt).unwrap()[0].size, 16);
    let guest = Scope::new("desk", "org", "other").unwrap();
    assert_eq!(
        two.files(&guest, "s", &paused.receipt),
        Err(Error::Unavailable)
    );
    let unsupported = Runtime::new(|_: Turn<'_>| panic!(), open())
        .with_interactions("v1", 60000, Review)
        .unwrap();
    assert_eq!(
        unsupported.respond(&user, "s", &id, Answer::Option("approve")),
        Err(Error::Rejected)
    );
    let done = two
        .respond(&user, "s", &id, Answer::Option("approve"))
        .unwrap();
    assert_eq!(done.receipt, paused.receipt);
    assert_eq!(done.status, Status::Completed);
    assert_eq!(
        two.send_files(&user, "s", "evidence", "k", &[file], |_| true),
        Ok(done)
    );
    assert_eq!(two.send(&user, "s", "evidence", "k"), Err(Error::Conflict));
    for changed in [
        FileInput {
            data: b"changed",
            ..file
        },
        FileInput {
            filename: "new.md",
            ..file
        },
        FileInput {
            media_type: "text/plain",
            ..file
        },
    ] {
        assert_eq!(
            two.send_files(&user, "s", "evidence", "k", &[changed], |_| true),
            Err(Error::Conflict)
        );
    }
    two.send(&user, "s", "again", "again").unwrap();
    host()
        .with_context_turns(1)
        .unwrap()
        .compact(&user, "s")
        .unwrap();
    let reopened = host();
    assert!(
        reopened
            .files(&user, "s", &paused.receipt)
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        reopened.send_files(&user, "s", "evidence", "k", &[file], |_| true),
        Err(Error::Conflict)
    );
    assert!(reopened.receipt_for(&user, "s", "again").unwrap().is_some());
    two.clear(&user, "s").unwrap();
    assert!(two.files(&user, "s", &paused.receipt).unwrap().is_empty());
}

#[test]
fn memory() {
    let store = MemoryStore::default();
    replay(|| store.clone());
}

#[cfg(feature = "sqlite")]
#[test]
fn sqlite() {
    let temp = tempfile::tempdir().unwrap();
    replay(|| ever_zero_agent::SqliteStore::open(temp.path().join("db")).unwrap());
}

#[test]
fn shared_channel_manifests_and_loading() {
    use ever_zero_agent::channel_documents::{Document as Doc, Failure, validate, with_documents};
    #[derive(Deserialize)]
    struct Manifest {
        name: String,
        size: usize,
        count: usize,
        sample: String,
        accepted: bool,
    }
    let cases: Vec<Manifest> = serde_json::from_str(include_str!(
        "../../../docs/specs/066-conversation-channels/documents-v1.json"
    ))
    .unwrap();
    for case in cases {
        let ids: Vec<_> = (0..case.count).map(|i| format!("v{i}")).collect();
        let names: Vec<_> = (0..case.count).map(|i| format!("note{i}.txt")).collect();
        let batch: Vec<_> = (0..case.count)
            .map(|i| Doc {
                reference: match case.sample.as_str() {
                    "reference" => "v",
                    "blank" => " ",
                    _ => &ids[i],
                },
                filename: match case.sample.as_str() {
                    "filename" => {
                        if i == 0 {
                            "a.txt"
                        } else {
                            "A.txt"
                        }
                    }
                    "path" => "../x",
                    _ => &names[i],
                },
                media_type: if case.sample == "type" {
                    "image/png"
                } else {
                    "text/plain"
                },
                size: case.size,
            })
            .collect();
        assert_eq!(validate(&batch).is_ok(), case.accepted, "{}", case.name);
    }
    let file = Doc {
        reference: "immutable",
        filename: "read.txt",
        media_type: "text/plain",
        size: 3,
    };
    let second = Doc {
        reference: "next",
        filename: "next.txt",
        ..file
    };
    let mut reads = 0;
    let mut grants = 0;
    let denied = with_documents(
        &[file, second],
        |_| {
            grants += 1;
            grants < 2
        },
        |_, _| {
            reads += 1;
            Ok(b"abc".to_vec())
        },
        |_| panic!("revoked"),
    );
    assert_eq!(denied, Err(Failure::Denied));
    assert_eq!(reads, 1);
    for bytes in [vec![1], vec![65, 0, 66], vec![255; 3]] {
        assert_eq!(
            with_documents(&[file], |_| true, |_, _| Ok(bytes.clone()), |_| ()),
            Err(Failure::Invalid)
        );
    }
    let user = owner();
    let runtime = Runtime::new(Reader, MemoryStore::default());
    runtime.open(&user, "s").unwrap();
    let result = with_documents(
        &[file],
        |_| true,
        |doc, _| {
            assert_eq!(doc.reference, "immutable");
            Ok(b"abc".to_vec())
        },
        |files| runtime.send_files(&user, "s", "read", "file-event", files, |_| true),
    )
    .unwrap()
    .unwrap();
    assert_eq!(result.status, Status::Completed);
}

#[test]
fn steering_excludes_approvals_and_file_deliveries() {
    let store = MemoryStore::default();
    let new_host = || Runtime::new(Reader, store.clone());
    let steer = || new_host().with_steering("v", |_| true).unwrap();
    assert!(matches!(
        steer().with_interactions("v", 60000, Review),
        Err(Error::Rejected)
    ));
    let guarded = new_host().with_interactions("v", 60000, Review).unwrap();
    assert!(matches!(
        guarded.with_steering("v", |_| true),
        Err(Error::Rejected)
    ));
    let host = steer();
    let user = owner();
    host.open(&user, "s").unwrap();
    let file = FileInput {
        filename: "note.md",
        media_type: "text/markdown",
        data: b"private evidence",
    };
    let reply = host
        .send_files(&user, "s", "evidence", "read", &[file], |receipt| {
            assert_eq!(
                steer().steer(&user, "s", receipt, "change", "edit"),
                Err(Error::Rejected)
            );
            true
        })
        .unwrap();
    assert_eq!(reply.status, Status::Completed);
}
