//! Document application and tier-zero export, spec 058 FR-006.
use crate::{
    Representation, WebDecision, WebRequest, decide_web_request,
    plan::{Document, DocumentError},
    routes::{Access, DocumentMatch, DocumentTable},
};
use http::{Method, Request, Response, header};
use serde::Serialize;
use std::collections::BTreeMap;

/// Isolated loads must not read or populate shared caches. Even an empty cookie triggers isolation.
pub enum LoadContext<'a, Principal> {
    Public,
    Isolated(Option<&'a Principal>),
}

/// Supply grounded, complete documents. Authentication and business grants belong to the host.
pub trait DocumentSource {
    type Principal;

    fn authorize(&self, _actor: &Self::Principal, _matched: &DocumentMatch<'_>) -> bool {
        false
    }

    fn load(
        &self,
        matched: &DocumentMatch<'_>,
        context: LoadContext<'_, Self::Principal>,
    ) -> Result<Document, DocumentError>;
}

pub struct DocumentApplication<S> {
    routes: DocumentTable,
    source: S,
}

impl<S: DocumentSource> DocumentApplication<S> {
    pub fn new(routes: DocumentTable, source: S) -> Self {
        Self { routes, source }
    }

    pub fn resolve(&self, path: &str) -> Result<DocumentMatch<'_>, u16> {
        self.routes.resolve(path)
    }

    /// Pass only a host-verified principal. No request headers are forwarded to the source.
    pub fn handle<B>(
        &self,
        request: &Request<B>,
        actor: Option<&S::Principal>,
    ) -> Response<String> {
        let matched = match self.resolve(request.uri().path()) {
            Ok(matched) => matched,
            Err(status) => return rejection(status),
        };
        if !matches!(*request.method(), Method::GET | Method::HEAD) {
            return response(WebDecision::reject(405), String::new());
        }
        let headers = request.headers();
        let private = matched.route.access == Access::Private;
        let mut accept = None::<String>;
        for value in headers.get_all(header::ACCEPT) {
            let Ok(value) = value.to_str() else {
                return response(WebDecision::reject(406), String::new());
            };
            if let Some(joined) = &mut accept {
                joined.push(',');
                joined.push_str(value);
            } else {
                accept = Some(value.to_owned());
            }
        }
        let policy = decide_web_request(WebRequest {
            method: request.method().as_str(),
            accept: accept.as_deref(),
            credentials: actor.is_some()
                || headers.contains_key(header::AUTHORIZATION)
                || headers.contains_key(header::COOKIE),
            private_route: private,
        });
        let Some(media) = policy.representation else {
            return response(policy, String::new());
        };
        if private && !actor.is_some_and(|actor| self.source.authorize(actor, &matched)) {
            return rejection(403);
        }
        let context = if policy.shared {
            LoadContext::Public
        } else {
            LoadContext::Isolated(actor)
        };
        match self
            .prepare(&matched, context)
            .and_then(|doc| doc.project(media))
        {
            Ok(body) => response(policy, body),
            Err(DocumentError::NotFound) => rejection(404),
            Err(error) => {
                let (status, code) = match error {
                    DocumentError::InvalidPlan => (502, "validation-failed"),
                    DocumentError::Projection => (500, "projection-failed"),
                    _ => (500, "invariant-violation"),
                };
                let mut failed = response(
                    WebDecision {
                        status,
                        representation: Some(Representation::Json),
                        shared: false,
                        ..policy
                    },
                    format!(r#"{{"error":"{code}"}}"#),
                );
                failed
                    .headers_mut()
                    .insert("x-ever-error", header::HeaderValue::from_static(code));
                failed
            }
        }
    }

    fn prepare(
        &self,
        matched: &DocumentMatch<'_>,
        context: LoadContext<'_, S::Principal>,
    ) -> Result<Document, DocumentError> {
        self.source.load(matched, context)?.compose(matched)
    }

    /// Spec 058 FR-007. UTF-8 bytes for an independent static publisher.
    pub fn export_static_files(
        &self,
        paths: &[&str],
    ) -> Result<BTreeMap<String, String>, ExportError> {
        if !paths.iter().all(|path| portable_path(path)) {
            return Err(ExportError::Path(400));
        }
        let mut artifact = self.export_static(paths)?;
        let mut files = BTreeMap::new();
        for head in artifact.tier0_routes {
            let path = &head.route;
            let prefix = if path == "/" {
                String::new()
            } else {
                format!("{}/", &path[1..])
            };
            files.insert(format!("{prefix}index.html"), head.html);
            let audiences = &artifact.route_audiences[path];
            for (ext, key) in [("json", &audiences.json), ("md", &audiences.markdown)] {
                let surface = artifact
                    .surfaces
                    .remove(key)
                    .ok_or(DocumentError::Projection)?;
                files.insert(format!("{prefix}index.{ext}"), surface.body);
            }
        }
        Ok(files)
    }

    /// Check all concrete targets before reading facts. No partial result escapes on failure.
    pub fn export_static(&self, paths: &[&str]) -> Result<DocumentArtifact, ExportError> {
        let targets = self.routes.public_paths(paths).map_err(ExportError::Path)?;
        let mut artifact = DocumentArtifact::default();
        for path in targets {
            let matched = self.resolve(path).map_err(ExportError::Path)?;
            let doc = self.prepare(&matched, LoadContext::Public)?;
            let json = format!("{path}?format=json");
            let markdown = format!("{path}?format=markdown");
            artifact.tier0_routes.push(HtmlRoute {
                route: path.to_owned(),
                html: doc.project(Representation::Html)?,
            });
            for (key, media) in [
                (&json, Representation::Json),
                (&markdown, Representation::Markdown),
            ] {
                artifact.surfaces.insert(
                    key.clone(),
                    Surface {
                        body: doc.project(media)?,
                        content_type: content_type(media),
                    },
                );
            }
            artifact
                .route_audiences
                .insert(path.into(), RouteAudiences { json, markdown });
        }
        Ok(artifact)
    }
}

fn portable_path(path: &str) -> bool {
    if path == "/" {
        return true;
    }
    path.len() <= 1024
        && path.strip_prefix('/').is_some_and(|tail| {
            tail.split('/').all(|part| {
                let bytes = part.as_bytes();
                !bytes.is_empty()
                    && bytes.len() <= 64
                    && bytes[0].is_ascii_alphanumeric()
                    && bytes.iter().all(|b| {
                        b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'_')
                    })
                    && !matches!(part, "con" | "nul" | "aux" | "prn")
                    && !(bytes.len() == 4
                        && (part.starts_with("com") || part.starts_with("lpt"))
                        && matches!(bytes[3], b'1'..=b'9'))
            })
        })
}

fn content_type(media: Representation) -> String {
    format!("{}; charset=utf-8", media.media_type())
}

fn rejection(status: u16) -> Response<String> {
    Response::builder()
        .status(status)
        .header(header::CACHE_CONTROL, "private, no-store")
        .body(String::new())
        .expect("fixed rejection headers")
}

fn response(decision: WebDecision, body: String) -> Response<String> {
    let mut builder = Response::builder().status(decision.status);
    for (name, value) in decision.headers() {
        if name != "content-type" {
            builder = builder.header(name, value);
        }
    }
    if let Some(media) = decision.representation {
        builder = builder
            .header(header::CONTENT_TYPE, content_type(media))
            .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff");
        if media == Representation::Html {
            builder = builder.header(
                header::CONTENT_SECURITY_POLICY,
                "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
            );
        }
    }
    builder
        .body(if decision.send_body {
            body
        } else {
            String::new()
        })
        .expect("fixed response headers")
}

#[derive(Debug, PartialEq, Eq)]
pub enum ExportError {
    Path(u16),
    Document(DocumentError),
}

impl From<DocumentError> for ExportError {
    fn from(error: DocumentError) -> Self {
        Self::Document(error)
    }
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentArtifact {
    pub tier0_routes: Vec<HtmlRoute>,
    pub surfaces: BTreeMap<String, Surface>,
    pub route_audiences: BTreeMap<String, RouteAudiences>,
}

#[derive(Debug, Serialize)]
pub struct HtmlRoute {
    pub route: String,
    pub html: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Surface {
    pub body: String,
    pub content_type: String,
}

#[derive(Debug, Serialize)]
pub struct RouteAudiences {
    pub json: String,
    pub markdown: String,
}
