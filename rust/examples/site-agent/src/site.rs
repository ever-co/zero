use crate::library::{Conversations, Library, LibraryAgent, Reader, SESSION, documents};
use ever_zero_agent::{
    Answer, Error, InputKind, InputRequest, Interaction, InteractionContext, InteractionPolicy,
    MemoryStore, Runtime, Scope,
};
use ever_zero_web::conversation::ConversationAction;
use ever_zero_web::{
    actions::{ActionAuthorization, ActionIdentity, authorize_action},
    application::{DocumentApplication, DocumentArtifact},
};
use http::{HeaderValue, Method, Request, Response, header};
use std::io::{self, Read};
use std::net::{Ipv4Addr, SocketAddr};
use std::sync::Arc;
use uuid::Uuid;

mod notes;
mod questions;

const TENANT: &str = "central";

const MAX_BODY: usize = 65_536;

struct Member {
    authorization: String,
    csrf: String,
    question_key: std::sync::Mutex<Option<String>>,
    reader: Reader,
}

pub struct Site {
    authority: String,
    origin: String,
    members: Vec<Member>,
    pub documents: DocumentApplication<Library>,
    conversations: Arc<Conversations>,
}

/// Optional practice exercise. It never grants access to a tool or a private page.
struct Review;
impl InteractionPolicy for Review {
    fn request(&self, ctx: &InteractionContext<'_>) -> Result<Option<InputRequest>, Error> {
        Ok(ctx
            .message
            .starts_with("Review first: ")
            .then(|| InputRequest {
                prompt: "Submit this question to the reading desk?".into(),
                kind: InputKind::Approval,
            }))
    }
    fn validate(&self, _: &InteractionContext<'_>, _: &Interaction, answer: &Answer<'_>) -> bool {
        matches!(answer, Answer::Option("approve"))
    }
}

fn agent() -> Arc<Conversations> {
    Arc::new(
        Runtime::new(LibraryAgent, MemoryStore::default())
            .with_interactions("review-v1", 120000, Review)
            .expect("fixed review policy"),
    )
}

pub fn public_files() -> io::Result<std::collections::BTreeMap<String, String>> {
    documents(agent())
        .export_static_files(&["/"])
        .map_err(|_| io::Error::other("file export failed"))
}

pub fn public_export() -> io::Result<DocumentArtifact> {
    documents(agent())
        .export_static(&["/"])
        .map_err(|_| io::Error::other("export failed"))
}

fn one<'a>(request: &'a Request<()>, name: &str) -> Option<&'a str> {
    let mut values = request.headers().get_all(name).iter();
    let value = values.next()?.to_str().ok()?;
    values.next().is_none().then_some(value)
}

fn private(status: u16, body: String) -> Response<String> {
    let mut builder = Response::builder()
        .status(status)
        .header(header::CACHE_CONTROL, "private, no-store")
        .header(header::VARY, "Origin, Cookie, Authorization")
        .header(header::CONTENT_TYPE, "application/json; charset=utf-8")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff");
    if status == 405 {
        builder = builder.header(header::ALLOW, "POST");
    }
    builder.body(body).expect("fixed response headers")
}

pub fn reject(status: u16) -> Response<String> {
    private(status, String::new())
}

impl Site {
    pub fn new(address: SocketAddr, credentials: [Option<String>; 2]) -> io::Result<Self> {
        if address.ip() != Ipv4Addr::LOCALHOST {
            return Err(io::Error::other("expected an IPv4 loopback listener"));
        }
        let conversations = agent();
        let mut members: Vec<Member> = Vec::new();
        for (name, token) in ["alice", "bob"].into_iter().zip(credentials) {
            let Some(token) = token else { continue };
            let authorization = format!("Bearer {token}");
            if !(32..=128).contains(&token.len())
                || !token.bytes().all(|b| b.is_ascii_alphanumeric())
                || members.iter().any(|m| m.authorization == authorization)
            {
                return Err(io::Error::other(
                    "invalid or duplicate local reader credential",
                ));
            }
            let scope = Scope::new("library", TENANT, name).map_err(io::Error::other)?;
            conversations
                .open(&scope, SESSION)
                .map_err(io::Error::other)?;
            members.push(Member {
                authorization,
                csrf: Uuid::new_v4().to_string(),
                question_key: std::sync::Mutex::new(None),
                reader: Reader {
                    name,
                    scope,
                    grants: &[
                        "desk",
                        "ask",
                        "ask.upload",
                        "ask.view",
                        "ask.respond",
                        "ask.cancel",
                    ],
                },
            });
        }
        Ok(Self {
            authority: address.to_string(),
            origin: format!("http://{address}"),
            members,
            documents: documents(Arc::clone(&conversations)),
            conversations,
        })
    }

    pub fn handle(&self, request: &Request<()>, body: &mut dyn Read) -> Response<String> {
        if one(request, "host") != Some(self.authority.as_str())
            || request.uri().authority().is_some()
            || request.uri().query().is_some()
        {
            return reject(400);
        }
        let member = one(request, "authorization")
            .and_then(|value| self.members.iter().find(|m| m.authorization == value));
        if matches!(
            request.uri().path(),
            "/questions" | "/questions/decision" | "/questions.css"
        ) {
            return self.questions(request, body, member);
        }
        let action = match request.uri().path() {
            "/ask" => Some(ConversationAction::Send),
            "/ask/view" => Some(ConversationAction::View),
            "/ask/cancel" => Some(ConversationAction::Cancel),
            "/ask/respond" => Some(ConversationAction::Respond),
            _ => None,
        };
        if let Some(action) = action {
            return self.ask(request, body, member, action);
        }
        let mut response = self.documents.handle(request, member.map(|m| &m.reader));
        if let Some(member) = member
            && response.status().is_success()
            && request.method() == Method::GET
            && request.uri().path() == "/desk"
        {
            response.headers_mut().insert(
                "x-csrf-token",
                HeaderValue::from_str(&member.csrf).expect("UUID"),
            );
        }
        response
    }

    fn ask(
        &self,
        request: &Request<()>,
        body: &mut dyn Read,
        member: Option<&Member>,
        action: ConversationAction,
    ) -> Response<String> {
        let key = one(request, "idempotency-key");
        let auth = ActionAuthorization {
            method: request.method().as_str(),
            expected_origin: &self.origin,
            origin: one(request, "origin"),
            action: action.grant(),
            identity: member.map(|m| ActionIdentity {
                tenant_id: TENANT,
                principal_id: m.reader.name,
                grants: m.reader.grants,
            }),
            csrf_verified: member
                .is_some_and(|m| one(request, "x-csrf-token") == Some(m.csrf.as_str())),
            idempotency_key: key,
        };
        let status = authorize_action(&auth);
        if status != 200 {
            return reject(status);
        }
        let Some(member) = member else {
            return reject(403);
        };
        if action == ConversationAction::Send && notes::multipart(request) {
            return self.upload(request, body, member, Some(&auth));
        }
        if !one(request, "content-type").is_some_and(|v| v.eq_ignore_ascii_case("application/json"))
            || request.headers().contains_key(header::CONTENT_ENCODING)
        {
            return reject(415);
        }

        let mut bytes = Vec::new();
        if body
            .take((MAX_BODY + 1) as u64)
            .read_to_end(&mut bytes)
            .is_err()
        {
            return reject(400);
        }
        if bytes.len() > MAX_BODY {
            return reject(413);
        }
        match action.execute(
            &auth,
            &self.conversations,
            &member.reader.scope,
            SESSION,
            &bytes,
        ) {
            Ok(view) => private(200, view.to_string()),
            Err(status) => reject(status),
        }
    }
}
