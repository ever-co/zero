//! Document application and tier-zero export, spec 058 FR-006.
use crate::{
    Representation, WebDecision, WebRequest, decide_web_request,
    discovery::{DocumentDiscovery, Index},
    plan::{Document, DocumentError},
    progressive::{PageSection, SectionBody, SiteNavigation},
    routes::{Access, DocumentMatch, DocumentTable},
    site::DocumentSite,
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
    site: Option<DocumentSite>,
    navigation: Option<SiteNavigation>,
    discovery: Option<Index>,
}

impl<S: DocumentSource> DocumentApplication<S> {
    pub fn new(routes: DocumentTable, source: S) -> Self {
        Self {
            routes,
            source,
            site: None,
            navigation: None,
            discovery: None,
        }
    }

    /// Enable host-owned HTML presentation after validating the entire site.
    pub fn with_site(mut self, site: DocumentSite) -> Result<Self, &'static str> {
        site.validate(&self.routes)?;
        if let Some(index) = &self.discovery {
            index.check_site(&site)?;
        }
        self.site = Some(site);
        Ok(self)
    }

    /// Publish only the configured concrete public pages. No document is read here.
    pub fn with_discovery(mut self, settings: DocumentDiscovery) -> Result<Self, &'static str> {
        let index = Index::compile(settings, &self.routes)?;
        if let Some(site) = &self.site {
            index.check_site(site)?;
        }
        self.discovery = Some(index);
        Ok(self)
    }

    /// Separate root files. Keep the existing three-file document contract intact.
    pub fn discovery_files(&self) -> BTreeMap<String, String> {
        self.discovery
            .as_ref()
            .map(|index| index.files.clone())
            .unwrap_or_default()
    }

    /// Add public, canonical links to the site's ordinary and static HTML.
    pub fn with_navigation(mut self, menu: SiteNavigation) -> Result<Self, &'static str> {
        if self.site.is_none() {
            return Err("navigation requires a site");
        }
        menu.validate(&self.routes)?;
        self.navigation = Some(menu);
        Ok(self)
    }

    /// Keep delayed sections out of the public cache. The caller owns per-read authorization.
    pub fn handle_progressive<B, I: Iterator<Item = Result<PageSection, DocumentError>>>(
        &self,
        request: &Request<B>,
        actor: Option<&S::Principal>,
        sections: I,
    ) -> Result<Response<SectionBody<I>>, &'static str> {
        self.sections(request, actor, sections)
    }

    /// The HTTP server pulls each section independently. Use a fresh closure
    /// per request and recheck the caller's grant in each future.
    #[cfg(feature = "stream")]
    pub fn handle_stream<B, Next, Read>(
        &self,
        request: &Request<B>,
        actor: Option<&S::Principal>,
        next: Next,
    ) -> Result<Response<crate::progressive::SectionStream<Next, Read>>, &'static str>
    where
        Next: FnMut() -> Read,
        Read: std::future::Future<Output = Option<Result<PageSection, DocumentError>>>,
    {
        self.sections(request, actor, Box::new(next))
            .map(|response| response.map(crate::progressive::SectionStream::new))
    }

    fn sections<B, I>(
        &self,
        request: &Request<B>,
        actor: Option<&S::Principal>,
        sections: I,
    ) -> Result<Response<SectionBody<I>>, &'static str> {
        let site = self
            .site
            .as_ref()
            .ok_or("progressive rendering requires a site")?;
        let mut response = self.handle(request, actor);
        let html = response.status() == 200
            && response
                .headers()
                .get(header::CONTENT_TYPE)
                .is_some_and(|v| v == "text/html; charset=utf-8");
        if html {
            response.headers_mut().insert(
                header::CACHE_CONTROL,
                header::HeaderValue::from_static("private, no-store"),
            );
            response.headers_mut().remove(header::CONTENT_LENGTH);
        }
        let error = (html && request.method() == Method::GET).then_some(&site.error);
        Ok(response.map(|body| SectionBody::new(body, sections, error)))
    }

    fn project(
        &self,
        path: &str,
        matched: &DocumentMatch<'_>,
        doc: &Document,
        media: Representation,
    ) -> Result<String, DocumentError> {
        let body = doc.project(media)?;
        match (&self.site, media) {
            (Some(site), Representation::Html) => {
                let mut content = self
                    .navigation
                    .as_ref()
                    .map(|n| n.render(path))
                    .unwrap_or_default();
                content.push_str(&body);
                Ok(site.html(matched, &content))
            }
            _ => Ok(body),
        }
    }

    pub fn resolve(&self, path: &str) -> Result<DocumentMatch<'_>, u16> {
        self.routes.resolve(path)
    }

    /// Route reviewed media before document resolution, with one binary HTTP response type.
    #[cfg(feature = "page")]
    pub fn handle_with_assets<B>(
        &self,
        request: &Request<B>,
        actor: Option<&S::Principal>,
        assets: &crate::assets::AssetCatalog,
    ) -> Response<Vec<u8>> {
        assets
            .serve(request, actor.is_some())
            .unwrap_or_else(|| self.handle(request, actor).map(String::into_bytes))
    }

    /// Pass only a host-verified principal. No request headers are forwarded to the source.
    pub fn handle<B>(
        &self,
        request: &Request<B>,
        actor: Option<&S::Principal>,
    ) -> Response<String> {
        if let Some(index) = &self.discovery {
            if let Some(response) = index.serve(request, actor.is_some(), |target| {
                self.document(target, actor)
            }) {
                return response;
            }
            let mut response = self.present(request, actor);
            index.link(&mut response, request.uri().path());
            return response;
        }
        self.present(request, actor)
    }

    fn present<B>(&self, request: &Request<B>, actor: Option<&S::Principal>) -> Response<String> {
        let Some(site) = &self.site else {
            return self.document(request, actor);
        };
        if let Some(redirect) = site.redirect(request) {
            return redirect;
        }
        let result = self.document(request, actor);
        let status = result.status().as_u16();
        if status != 404 && status < 500 {
            return result;
        }
        let Some(policy) = request_policy(request, true, true) else {
            return result;
        };
        if policy.representation != Some(Representation::Html) {
            return result;
        }
        let mut fallback = response(WebDecision { status, ..policy }, site.fallback(status));
        if let Some(code) = result.headers().get("x-ever-error") {
            fallback.headers_mut().insert("x-ever-error", code.clone());
        }
        fallback
    }

    fn document<B>(&self, request: &Request<B>, actor: Option<&S::Principal>) -> Response<String> {
        let matched = match self.resolve(request.uri().path()) {
            Ok(matched) => matched,
            Err(status) => return rejection(status),
        };
        if !matches!(*request.method(), Method::GET | Method::HEAD) {
            return response(WebDecision::reject(405), String::new());
        }
        let private = matched.route.access == Access::Private;
        let Some(policy) = request_policy(request, actor.is_some(), private) else {
            return response(WebDecision::reject(406), String::new());
        };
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
            .and_then(|doc| self.project(request.uri().path(), &matched, &doc, media))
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
                html: self.project(path, &matched, &doc, Representation::Html)?,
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

pub(crate) fn request_policy<B>(
    request: &Request<B>,
    authenticated: bool,
    private_route: bool,
) -> Option<WebDecision> {
    let headers = request.headers();
    let mut accept = None::<String>;
    for value in headers.get_all(header::ACCEPT) {
        let value = value.to_str().ok()?;
        if let Some(joined) = &mut accept {
            joined.push(',');
            joined.push_str(value);
        } else {
            accept = Some(value.to_owned());
        }
    }
    Some(decide_web_request(WebRequest {
        method: request.method().as_str(),
        accept: accept.as_deref(),
        credentials: authenticated
            || headers.contains_key(header::AUTHORIZATION)
            || headers.contains_key(header::COOKIE),
        private_route,
    }))
}

pub(crate) fn portable_path(path: &str) -> bool {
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

pub(crate) fn response(decision: WebDecision, body: String) -> Response<String> {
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
