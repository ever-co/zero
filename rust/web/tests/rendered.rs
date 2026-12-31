//! Shared rendered responses + artifacts, 058 FR-006.
use ever_zero_web::{
    application::{DocumentApplication, DocumentSource, ExportError, LoadContext},
    plan::{Document, DocumentError},
    routes::{DocumentMatch, DocumentRoute, DocumentTable},
    site::{DocumentSite, Redirect},
};
use http::{Request, header};
use serde::Deserialize;
use serde_json::Value;
use std::cell::Cell;

#[derive(Deserialize)]
struct Fixture {
    plan: Value,
    routes: Vec<DocumentRoute>,
    export: Vec<String>,
    cases: Vec<Case>,
}

#[derive(Deserialize)]
struct Case {
    name: String,
    path: String,
    method: String,
    accept: Option<String>,
    actor: Option<String>,
    credential: Option<String>,
    status: u16,
    media: Option<String>,
    #[serde(default)]
    public: bool,
    location: Option<String>,
    frame: Option<String>,
}

impl Case {
    fn expected_body<'a>(&self, artifact: &'a Value) -> &'a str {
        if self.method == "HEAD" {
            return "";
        }
        if self.status == 500 {
            return r#"{"error":"projection-failed"}"#;
        }
        if self.status != 200 {
            return "";
        }
        let path = match self.path.as_str() {
            "/workspace/blue" => "/articles/%C3%A9",
            path => path,
        };
        let format = match self.media.as_deref() {
            Some("application/json") => "json",
            Some("text/markdown") => "markdown",
            _ => {
                return artifact["tier0Routes"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .find(|entry| entry["route"] == path)
                    .unwrap()["html"]
                    .as_str()
                    .unwrap();
            }
        };
        let key = artifact["routeAudiences"][path][format].as_str().unwrap();
        artifact["surfaces"][key]["body"].as_str().unwrap()
    }
}

struct Source<'a> {
    plan: Vec<u8>,
    calls: &'a Cell<usize>,
    shared: &'a Cell<bool>,
}

impl DocumentSource for Source<'_> {
    type Principal = String;

    fn authorize(&self, actor: &String, matched: &DocumentMatch<'_>) -> bool {
        matched.params.get("team") == Some(actor)
    }

    fn load(
        &self,
        _: &DocumentMatch<'_>,
        context: LoadContext<'_, String>,
    ) -> Result<Document, DocumentError> {
        self.calls.set(self.calls.get() + 1);
        self.shared.set(matches!(context, LoadContext::Public));
        Document::from_json(&self.plan)
    }
}

#[test]
fn rendered_v1() {
    let fixture: Fixture = serde_json::from_str(include_str!(
        "../../../packages/runtime/test/web/rendered-v1.json"
    ))
    .unwrap();
    let artifact: Value = serde_json::from_str(include_str!(
        "../../../packages/runtime/test/web/rendered-artifact-v1.json"
    ))
    .unwrap();
    let calls = Cell::new(0);
    let shared = Cell::new(false);
    let app = DocumentApplication::new(
        DocumentTable::compile(fixture.routes).unwrap(),
        Source {
            plan: serde_json::to_vec(&fixture.plan).unwrap(),
            calls: &calls,
            shared: &shared,
        },
    );
    #[cfg(feature = "page")]
    {
        let media = ever_zero_web::assets::AssetCatalog::compile(vec![
            ever_zero_web::assets::PublicAsset {
                id: "body".into(),
                media_type: "font/woff2".into(),
                bytes: b"wOF2".to_vec(),
                width: None,
                height: None,
            },
        ])
        .unwrap();
        let request = Request::builder()
            .uri(&media.address("body").unwrap().url)
            .body(())
            .unwrap();
        let res = app.handle_with_assets(&request, None, &media);
        assert_eq!(res.body(), b"wOF2");
        assert_eq!(res.headers()["content-type"], "font/woff2");
        assert_eq!(calls.get(), 0);
    }
    for row in fixture.cases {
        let name = &row.name;
        let mut req = Request::builder()
            .method(row.method.as_str())
            .uri(row.path.as_str());
        if let Some(accept) = &row.accept {
            req = req.header(header::ACCEPT, accept);
        }
        if let Some(credential) = &row.credential {
            req = req.header(credential, "");
        }
        calls.set(0);
        let response = app.handle(&req.body(()).unwrap(), row.actor.as_ref());
        let headers = response.headers();
        assert_eq!(response.status(), row.status, "{name}");
        assert_eq!(
            headers[header::CACHE_CONTROL],
            if row.public {
                "no-cache"
            } else {
                "private, no-store"
            },
            "{name}"
        );
        assert_eq!(
            headers
                .get(header::CONTENT_TYPE)
                .map(|v| v.to_str().unwrap().to_string()),
            row.media.as_ref().map(|m| format!("{m}; charset=utf-8")),
            "{name}"
        );
        assert_eq!(
            headers.get(header::ALLOW).map(|v| v.to_str().unwrap()),
            (row.status == 405).then_some("GET, HEAD"),
            "{name}"
        );
        assert_eq!(response.body(), row.expected_body(&artifact), "{name}");
        if row.status == 200 {
            assert_eq!(shared.get(), row.public, "{name}");
            assert!(
                headers[header::VARY]
                    .to_str()
                    .unwrap()
                    .contains("Authorization")
            );
        }
        assert_eq!(
            calls.get(),
            usize::from(matches!(row.status, 200 | 500)),
            "{name}"
        );
    }

    calls.set(0);
    assert_eq!(
        app.export_static(&["/", "/workspace/blue"]).unwrap_err(),
        ExportError::Path(403)
    );
    assert_eq!(calls.get(), 0);
    let paths = fixture
        .export
        .iter()
        .map(String::as_str)
        .collect::<Vec<_>>();
    let first = app.export_static(&paths).unwrap();
    assert_eq!(calls.get(), 2);
    assert!(shared.get());
    assert_eq!(serde_json::to_value(&first).unwrap(), artifact);
    assert_eq!(
        serde_json::to_vec(&first).unwrap(),
        serde_json::to_vec(&app.export_static(&paths).unwrap()).unwrap()
    );
    assert_eq!(
        app.export_static(&["/", "/broken"]).unwrap_err(),
        ExportError::Document(DocumentError::Projection)
    );

    // A verified session can arrive through a host transport with no credential headers.
    let req = Request::builder()
        .uri("/")
        .header(header::ACCEPT, "text/html;q=0.1")
        .header(header::ACCEPT, "application/json")
        .body(())
        .unwrap();
    let response = app.handle(&req, Some(&"blue".into()));
    assert_eq!(
        response.headers()[header::CONTENT_TYPE],
        "application/json; charset=utf-8"
    );
    assert_eq!(
        response.headers()[header::CACHE_CONTROL],
        "private, no-store"
    );
    assert!(!shared.get());
}

#[test]
fn reject_unsupported_or_excessive_plans() {
    use serde_json::json;
    let mut plan = json!({"catalogId":"ever-zero.web", "catalogVersion":"1.0.0"});
    let rejects = |value: &Value| {
        assert_eq!(
            Document::from_json(&serde_json::to_vec(value).unwrap()).unwrap_err(),
            DocumentError::InvalidPlan,
        )
    };
    for root in [
        json!({"component":"Script","props":{}}),
        json!({"component":"Main","props":{"text":"hidden","href":"/private"}}),
        json!({"component":"Main","props":{},"interactivity":[]}),
        json!({"component":"Main","props":{"text":"a".repeat(65537)}}),
        json!({"component":"Main","props":{},"children":vec![json!({"component":"Text","props":{}});512]}),
    ] {
        plan["root"] = root;
        rejects(&plan);
    }
    let mut root = json!({"component":"Text","props":{}});
    for _ in 0..32 {
        root = json!({"component":"Section","props":{},"children":[root]});
    }
    plan["root"] = root;
    rejects(&plan);
    plan["root"] = json!({"component":"Main","props":{}});
    plan["catalogId"] = json!("unknown");
    rejects(&plan);
    assert_eq!(
        Document::from_json(&vec![b' '; 262145]).unwrap_err(),
        DocumentError::InvalidPlan
    );
}

#[test]
fn failed_loads_and_default_grants_fail_closed() {
    struct Broken(DocumentError);
    impl DocumentSource for Broken {
        type Principal = ();
        fn load(
            &self,
            matched: &DocumentMatch<'_>,
            _: LoadContext<'_, ()>,
        ) -> Result<Document, DocumentError> {
            assert_eq!(matched.route.pattern, "/");
            Err(self.0)
        }
    }

    let fixture: Fixture = serde_json::from_str(include_str!(
        "../../../packages/runtime/test/web/rendered-v1.json"
    ))
    .unwrap();
    for (error, status) in [
        (DocumentError::NotFound, 404),
        (DocumentError::InvalidPlan, 502),
        (DocumentError::Unavailable, 500),
    ] {
        let app = DocumentApplication::new(
            DocumentTable::compile(fixture.routes.clone()).unwrap(),
            Broken(error),
        );
        let private = Request::builder().uri("/workspace/blue").body(()).unwrap();
        assert_eq!(app.handle(&private, Some(&())).status(), 403);
        let head = Request::builder().method("HEAD").uri("/").body(()).unwrap();
        let response = app.handle(&head, None);
        assert_eq!(response.status(), status);
        assert_eq!(
            response.headers()[header::CACHE_CONTROL],
            "private, no-store"
        );
        assert!(response.body().is_empty());
        assert_eq!(
            app.export_static(&["/"]).unwrap_err(),
            ExportError::Document(error)
        );
    }
}

#[test]
fn shared_static_files_v1() {
    use std::collections::BTreeMap;
    #[derive(Deserialize)]
    struct Files {
        paths: Vec<String>,
        reject: Vec<String>,
        expected: BTreeMap<String, String>,
    }

    let fixture: Fixture = serde_json::from_str(include_str!(
        "../../../packages/runtime/test/web/rendered-v1.json"
    ))
    .unwrap();
    let artifact: Value = serde_json::from_str(include_str!(
        "../../../packages/runtime/test/web/rendered-artifact-v1.json"
    ))
    .unwrap();
    let files: Files = serde_json::from_str(include_str!(
        "../../../packages/runtime/test/web/static-files-v1.json"
    ))
    .unwrap();
    let calls = Cell::new(0);
    let shared = Cell::new(false);
    let app = DocumentApplication::new(
        DocumentTable::compile(fixture.routes).unwrap(),
        Source {
            plan: serde_json::to_vec(&fixture.plan).unwrap(),
            calls: &calls,
            shared: &shared,
        },
    );
    for bad in files.reject {
        assert!(app.export_static_files(&["/", &bad]).is_err(), "{bad}");
    }
    let paths = files.paths.iter().map(String::as_str).collect::<Vec<_>>();
    let output = app.export_static_files(&paths).unwrap();
    assert_eq!(output.len(), files.expected.len() * 3);
    for (prefix, path) in files.expected {
        let head = artifact["tier0Routes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|head| head["route"] == path)
            .unwrap();
        assert_eq!(
            output[&format!("{prefix}index.html")],
            head["html"].as_str().unwrap()
        );
        for (format, ext) in [("json", "json"), ("markdown", "md")] {
            let key = artifact["routeAudiences"][&path][format].as_str().unwrap();
            assert_eq!(
                output[&format!("{prefix}index.{ext}")],
                artifact["surfaces"][key]["body"].as_str().unwrap()
            );
        }
    }
}

// 058 FR-008. Validate the entire site, including aliases and exported HTML.
#[derive(Deserialize)]
struct Pages {
    site: DocumentSite,
    templates: std::collections::BTreeMap<String, String>,
    invalid: Vec<Redirect>,
    cases: Vec<Case>,
}

#[test]
fn site_v1() {
    let fixture: Fixture = serde_json::from_str(include_str!(
        "../../../packages/runtime/test/web/rendered-v1.json"
    ))
    .unwrap();
    let artifact: Value = serde_json::from_str(include_str!(
        "../../../packages/runtime/test/web/rendered-artifact-v1.json"
    ))
    .unwrap();
    let pages: Pages = serde_json::from_str(include_str!(
        "../../../packages/runtime/test/web/site-v1.json"
    ))
    .unwrap();
    let calls = Cell::new(0);
    let shared = Cell::new(false);
    let app = || {
        DocumentApplication::new(
            DocumentTable::compile(fixture.routes.clone()).unwrap(),
            Source {
                plan: serde_json::to_vec(&fixture.plan).unwrap(),
                calls: &calls,
                shared: &shared,
            },
        )
    };
    for redirect in pages.invalid {
        let mut bad = pages.site.clone();
        bad.redirects.push(redirect);
        assert!(app().with_site(bad).is_err());
    }
    let mut bad = pages.site.clone();
    bad.language = "en-uk-x".into();
    assert!(app().with_site(bad).is_err());
    let mut bad = pages.site.clone();
    bad.pages.clear();
    assert!(app().with_site(bad).is_err());
    let mut bad = pages.site.clone();
    bad.error.title = "é".repeat(129);
    assert!(app().with_site(bad).is_err());

    let host = app().with_site(pages.site).unwrap();
    let files = host.export_static_files(&["/"]).unwrap();
    assert!(host.export_static_files(&["/start"]).is_err());
    for row in pages.cases {
        let name = &row.name;
        let mut request = Request::builder()
            .method(row.method.as_str())
            .uri(row.path.as_str());
        if let Some(accept) = &row.accept {
            request = request.header(header::ACCEPT, accept);
        }
        if let Some(credential) = &row.credential {
            request = request.header(credential, "");
        }
        calls.set(0);
        let response = host.handle(&request.body(()).unwrap(), row.actor.as_ref());
        assert_eq!(response.status(), row.status, "{name}");
        let headers = response.headers();
        assert_eq!(
            headers[header::CACHE_CONTROL],
            if row.public {
                "no-cache"
            } else {
                "private, no-store"
            },
            "{name}"
        );
        assert_eq!(
            headers.get(header::LOCATION).map(|h| h.to_str().unwrap()),
            row.location.as_deref(),
            "{name}"
        );
        assert_eq!(
            headers.get(header::ALLOW).map(|h| h.to_str().unwrap()),
            (row.status == 405).then_some("GET, HEAD"),
            "{name}"
        );
        assert_eq!(
            headers
                .get(header::CONTENT_TYPE)
                .map(|h| h.to_str().unwrap().to_string()),
            row.media.as_ref().map(|m| format!("{m}; charset=utf-8")),
            "{name}"
        );
        let expected = row.expected_body(&artifact);
        let body = match &row.frame {
            Some(frame) => pages.templates[frame].replace("{fragment}", expected),
            None => expected.to_string(),
        };
        assert_eq!(response.body(), &body, "{name}");
        if name == "plain" {
            assert_eq!(files["index.html"], body);
        }
        assert_eq!(
            calls.get(),
            usize::from(matches!(row.status, 200 | 500)),
            "{name}"
        );
    }
}

#[test]
fn progressive_site() {
    use ever_zero_web::progressive::{PageSection, SiteNavigation};
    #[derive(Deserialize)]
    struct Data {
        navigation: SiteNavigation,
        section: PageSection,
        markup: String,
        html: String,
        failure: String,
        invalid: Vec<String>,
    }
    let data: Data = serde_json::from_str(include_str!(
        "../../../packages/runtime/test/web/progressive-v1.json"
    ))
    .unwrap();
    let fixture: Fixture = serde_json::from_str(include_str!(
        "../../../packages/runtime/test/web/rendered-v1.json"
    ))
    .unwrap();
    let pages: Pages = serde_json::from_str(include_str!(
        "../../../packages/runtime/test/web/site-v1.json"
    ))
    .unwrap();
    let calls = Cell::new(0);
    let shared = Cell::new(false);
    let app = || {
        DocumentApplication::new(
            DocumentTable::compile(fixture.routes.clone()).unwrap(),
            Source {
                plan: serde_json::to_vec(&fixture.plan).unwrap(),
                calls: &calls,
                shared: &shared,
            },
        )
        .with_site(pages.site.clone())
        .unwrap()
    };
    for path in data.invalid {
        let mut menu = data.navigation.clone();
        menu.links[1].path = path;
        assert!(app().with_navigation(menu).is_err());
    }
    let host = app().with_navigation(data.navigation).unwrap();
    let request = Request::get("/").body(()).unwrap();
    let files = host.export_static_files(&["/"]).unwrap();
    let html = &files["index.html"];
    assert!(html.contains(&data.markup));
    let reads = Cell::new(0);
    let sections = || {
        std::iter::from_fn(|| {
            reads.set(reads.get() + 1);
            Some(if reads.get() == 1 {
                Ok(data.section.clone())
            } else {
                Err(DocumentError::Unavailable)
            })
        })
    };
    let response = host.handle_progressive(&request, None, sections()).unwrap();
    assert_eq!(
        response.headers()[header::CACHE_CONTROL],
        "private, no-store"
    );
    let mut body = response.into_body();
    assert_eq!(body.next().unwrap() + "</body></html>", *html);
    assert_eq!(reads.get(), 0);
    assert_eq!(body.next().unwrap(), data.html);
    assert_eq!(body.next().unwrap(), data.failure);
    assert_eq!(body.next().unwrap(), "</body></html>");
    assert_eq!(body.next(), None);
    assert_eq!(reads.get(), 2);

    reads.set(0);
    let mut cancelled = host
        .handle_progressive(&request, None, sections())
        .unwrap()
        .into_body();
    assert!(cancelled.next().unwrap().contains(&data.markup));
    let _ = cancelled;
    for (path, method, accept) in [
        ("/start", "GET", "text/html"),
        ("/missing", "GET", "text/html"),
        ("/workspace/blue", "GET", "text/html"),
        ("/", "HEAD", "text/html"),
        ("/", "POST", "text/html"),
        ("/", "GET", "application/json"),
        ("/", "GET", "text/markdown"),
    ] {
        let req = Request::builder()
            .uri(path)
            .method(method)
            .header(header::ACCEPT, accept)
            .body(())
            .unwrap();
        let res = host
            .handle_progressive(&req, None, sections())
            .unwrap()
            .into_body()
            .collect::<String>();
        assert_eq!(res, *host.handle(&req, None).body());
    }
    assert_eq!(reads.get(), 0);
    for (paragraph, count) in [
        ("notes".to_owned(), 16),
        ("é".repeat(2048), 15),
        (" ".to_owned(), 0),
    ] {
        let source = std::iter::repeat_with(|| {
            Ok(PageSection {
                heading: "Index".into(),
                paragraphs: vec![paragraph.clone()],
            })
        });
        let res = host
            .handle_progressive(&request, None, source)
            .unwrap()
            .into_body()
            .collect::<String>();
        assert_eq!(res.matches("<h2>Index</h2>").count(), count);
        assert!(res.ends_with(&format!("{}</body></html>", data.failure)));
    }
}

#[test]
fn discovery_v1() {
    use ever_zero_web::discovery::DocumentDiscovery;
    let data: Value = serde_json::from_str(include_str!(
        "../../../packages/runtime/test/web/discovery-v1.json"
    ))
    .unwrap();
    let fixture: Fixture = serde_json::from_str(include_str!(
        "../../../packages/runtime/test/web/rendered-v1.json"
    ))
    .unwrap();
    let site: Value = serde_json::from_str(include_str!(
        "../../../packages/runtime/test/web/site-v1.json"
    ))
    .unwrap();
    let mut site: DocumentSite = serde_json::from_value(site["site"].clone()).unwrap();
    let settings: DocumentDiscovery = serde_json::from_value(data["settings"].clone()).unwrap();
    let calls = Cell::new(0);
    let shared = Cell::new(false);
    let make = |routes| {
        DocumentApplication::new(
            DocumentTable::compile(routes).unwrap(),
            Source {
                plan: serde_json::to_vec(&fixture.plan).unwrap(),
                calls: &calls,
                shared: &shared,
            },
        )
    };
    let build = || make(fixture.routes.clone());
    assert!(build().discovery_files().is_empty());
    let app = build()
        .with_site(site.clone())
        .unwrap()
        .with_discovery(settings.clone())
        .unwrap();
    assert_eq!(
        serde_json::to_value(app.discovery_files()).unwrap(),
        data["files"]
    );
    for (name, body) in app.discovery_files() {
        let path = format!("/{name}");
        let get = app.handle(
            &Request::get(&path)
                .header(header::HOST, "unrelated.test")
                .body(())
                .unwrap(),
            None,
        );
        assert_eq!(get.status(), 200);
        let media = if name.ends_with(".xml") {
            "application/xml"
        } else {
            "text/plain"
        };
        assert_eq!(
            get.headers()[header::CONTENT_TYPE],
            format!("{media}; charset=utf-8")
        );
        assert_eq!(get.headers()[header::X_CONTENT_TYPE_OPTIONS], "nosniff");
        assert_eq!(get.headers()[header::CACHE_CONTROL], "no-cache");
        assert_eq!(
            get.headers()[header::CONTENT_LENGTH],
            body.len().to_string()
        );
        assert_eq!(get.body(), &body);
        let head = app.handle(
            &Request::head(&path)
                .header(header::COOKIE, "")
                .body(())
                .unwrap(),
            None,
        );
        assert_eq!(head.headers()[header::CACHE_CONTROL], "private, no-store");
        assert_eq!(
            head.headers()[header::CONTENT_LENGTH],
            body.len().to_string()
        );
        assert!(head.body().is_empty());
    }
    for path in [
        "/index.md",
        "/articles/press_1-a/index.md",
        "/sitemap.xml",
        "/robots.txt",
        "/llms.txt",
    ] {
        let query = Request::get(format!("{path}?private=1")).body(()).unwrap();
        assert_eq!(app.handle(&query, None).status(), 404);
        let post = app.handle(&Request::post(path).body(()).unwrap(), None);
        assert_eq!(post.status(), 405);
        assert_eq!(post.headers()[header::ALLOW], "GET, HEAD");
        assert!(post.body().is_empty());
    }
    assert_eq!(calls.get(), 0);
    let exported = app
        .export_static_files(&["/", "/articles/press_1-a"])
        .unwrap();
    for page in &settings.pages {
        let md = format!("{}/index.md", page.path.trim_end_matches('/'));
        let get = app.handle(
            &Request::get(&page.path)
                .header(header::ACCEPT, "text/html")
                .body(())
                .unwrap(),
            None,
        );
        assert_eq!(
            get.headers()[header::LINK],
            format!(
                "<https://library.example/llms.txt>; rel=\"describedby\", <{}{md}>; rel=\"alternate\"; type=\"text/markdown\"",
                settings.origin
            )
        );
        let alias = app.handle(
            &Request::get(&md)
                .header(header::AUTHORIZATION, "")
                .header(header::ACCEPT, "text/html")
                .body(())
                .unwrap(),
            None,
        );
        assert_eq!(
            alias.headers()[header::CONTENT_TYPE],
            "text/markdown; charset=utf-8"
        );
        assert_eq!(alias.headers()[header::CACHE_CONTROL], "private, no-store");
        assert!(
            alias.headers()[header::LINK]
                .to_str()
                .unwrap()
                .ends_with(&format!(
                    "<{}{}>; rel=\"canonical\"",
                    settings.origin, page.path
                ))
        );
        assert_eq!(alias.body(), &exported[&md[1..]]);
        assert!(!shared.get());
        assert!(
            app.handle(&Request::head(&md).body(()).unwrap(), None)
                .body()
                .is_empty()
        );
    }
    assert!(
        !app.handle(&Request::get("/articles/other").body(()).unwrap(), None)
            .headers()
            .contains_key(header::LINK)
    );
    calls.set(0);
    for field in ["badOrigin", "badDate", "badPath"] {
        for case in data[field].as_array().unwrap() {
            let mut cfg = settings.clone();
            let bad = case.as_str().unwrap().to_string();
            match field {
                "badOrigin" => cfg.origin = bad,
                "badDate" => cfg.pages[0].modified = Some(bad),
                _ => cfg.pages[0].path = bad,
            }
            assert!(build().with_discovery(cfg).is_err(), "{field} {case}");
        }
    }
    let mut duplicate = settings.clone();
    duplicate.pages.push(settings.pages[0].clone());
    assert!(build().with_discovery(duplicate).is_err());
    site.redirects.push(Redirect {
        from: "/llms.txt".into(),
        to: "/".into(),
        status: 308,
    });
    assert!(
        build()
            .with_site(site.clone())
            .unwrap()
            .with_discovery(settings.clone())
            .is_err()
    );
    assert!(
        build()
            .with_discovery(settings.clone())
            .unwrap()
            .with_site(site)
            .is_err()
    );
    for pattern in ["/robots.txt", "/articles/:book/index.md", "/:file"] {
        let mut routes = fixture.routes.clone();
        routes.push(DocumentRoute {
            pattern: pattern.into(),
            access: ever_zero_web::routes::Access::Private,
            layouts: vec![],
        });
        assert!(make(routes).with_discovery(settings.clone()).is_err());
    }
    assert_eq!(calls.get(), 0);
}
