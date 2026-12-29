use crate::library::{ARTICLE, Conversations, Library, Reader, SESSION, documents};
use ever_zero_agent::{Error, ExtractiveAgent, MemoryStore, Runtime, Scope};
use ever_zero_web::{
    actions::{ActionAuthorization, ActionIdentity, authorize_action},
    application::{DocumentApplication, DocumentArtifact},
};
use http::{HeaderValue, Method, Request, Response, header};
use serde::Deserialize;
use std::io::{self, Read};
use std::net::{Ipv4Addr, SocketAddr};
use std::sync::Arc;
use uuid::Uuid;

const TENANT: &str = "central";
const ACTION: &str = "ask";
const MAX_BODY: usize = 65_536;

struct Member {
    authorization: String,
    csrf: String,
    reader: Reader,
}

pub struct Site {
    authority: String,
    origin: String,
    members: Vec<Member>,
    pub documents: DocumentApplication<Library>,
    conversations: Arc<Conversations>,
}

fn agent() -> Arc<Conversations> {
    Arc::new(Runtime::new(
        ExtractiveAgent::new(ARTICLE),
        MemoryStore::default(),
    ))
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

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Question {
    message: String,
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
                reader: Reader {
                    name,
                    scope,
                    grants: &["desk", ACTION],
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
        if request.uri().path() == "/ask" {
            return self.ask(request, body, member);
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
    ) -> Response<String> {
        let key = one(request, "idempotency-key");
        let status = authorize_action(&ActionAuthorization {
            method: request.method().as_str(),
            expected_origin: &self.origin,
            origin: one(request, "origin"),
            action: ACTION,
            identity: member.map(|m| ActionIdentity {
                tenant_id: TENANT,
                principal_id: m.reader.name,
                grants: m.reader.grants,
            }),
            csrf_verified: member
                .is_some_and(|m| one(request, "x-csrf-token") == Some(m.csrf.as_str())),
            idempotency_key: key,
        });
        if status != 200 {
            return reject(status);
        }
        let (Some(member), Some(key)) = (member, key) else {
            return reject(403);
        };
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
        if bytes.trim_ascii_start().first() != Some(&b'{') {
            return reject(422);
        }
        let Ok(question) = serde_json::from_slice::<Question>(&bytes) else {
            return reject(422);
        };
        match self
            .conversations
            .send(&member.reader.scope, SESSION, &question.message, key)
        {
            Ok(reply) => match reply.text {
                Some(text) => private(
                    200,
                    serde_json::json!({ "status": "completed", "text": text }).to_string(),
                ),
                None => reject(502),
            },
            Err(Error::Conflict) => reject(409),
            Err(Error::Invalid) => reject(422),
            Err(Error::Limit) => reject(429),
            Err(_) => reject(503),
        }
    }
}
